import { Express, NextFunction, Request, Response } from 'express';
import { readdirSync } from 'fs';
import { join, relative } from 'path';
import { ApiRoute, RouteInfo, RouteMethod } from '../types/ApiRoute';
import type { Logger } from '../server';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all'] as const;

interface RegisteredRoute {
  urlPath: string;
  filePath: string;
  dynamicSegments: number;
}

// A `:` not escaped by toUrlPath marks a route param.
const PARAM = /(?<!\\):/;

export function toUrlPath(relativePath: string): string {
  const urlSegment = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .map(segment => segment
      .split(/(\[[^\]]+\])/)
      .map(part => /^\[.+\]$/.test(part) ? ':' + part.slice(1, -1) : part.replace(/[(){}[\]+?!:*]/g, '\\$&'))
      .join(''))
    .join('/');

  return '/' + urlSegment.replace(/\/index$/, '').replace(/^index$/, '');
}

export function sortRoutes(routes: RegisteredRoute[]): RegisteredRoute[] {
  return [...routes].sort((a, b) => {
    if (a.dynamicSegments !== b.dynamicSegments) return a.dynamicSegments - b.dynamicSegments;
    // When dynamic segment count is equal, the route whose first dynamic segment
    // appears later is more specific and must be registered first.
    // e.g. /question/random before /question/:id
    const firstDynA = a.urlPath.split('/').findIndex(s => PARAM.test(s));
    const firstDynB = b.urlPath.split('/').findIndex(s => PARAM.test(s));
    return firstDynB - firstDynA;
  });
}

function collectRoutes(dirPath: string, basePath: string): RegisteredRoute[] {
  const routes: RegisteredRoute[] = [];
  const items = readdirSync(dirPath, { withFileTypes: true });

  for (const item of items) {
    const itemPath = join(dirPath, item.name);

    if (item.isDirectory()) {
      routes.push(...collectRoutes(itemPath, basePath));
    } else if (item.isFile() && item.name.endsWith('.js')) {
      const relativePath = relative(basePath, itemPath).replace(/\.js$/, '');
      const urlPath = toUrlPath(relativePath);
      const dynamicSegments = (urlPath.match(/(?<!\\):/g) ?? []).length;
      routes.push({ urlPath, filePath: itemPath, dynamicSegments });
    }
  }

  return routes;
}

interface ResolvedRoute {
  info: RouteInfo;
  route: ApiRoute;
}

async function resolveRoutes(routesPath: string): Promise<ResolvedRoute[]> {
  const sorted = sortRoutes(collectRoutes(routesPath, routesPath));
  const resolved: ResolvedRoute[] = [];

  for (const { urlPath, filePath } of sorted) {
    const routeModule = await import(filePath) as { route?: ApiRoute };
    const route = routeModule.route;

    if (route === null || typeof route !== 'object') {
      throw new Error(`[Router] Route file ${filePath} must export a \`route\` object (e.g. module.exports = { route })`);
    }

    const methods = METHODS
      .filter(method => route[method])
      .map(method => method.toUpperCase() as RouteMethod);
    const file = relative(routesPath, filePath).replace(/\\/g, '/');
    resolved.push({ info: { path: urlPath, methods, file }, route });
  }

  return resolved;
}

export async function listRoutes(routesPath: string): Promise<RouteInfo[]> {
  return (await resolveRoutes(routesPath)).map(({ info }) => info);
}

// Decode the request path before matching, so `/feed%7Brss%7D` reaches feed{rss}.js.
// `/`, `?`, `#` and `%` stay encoded: decoding them would change the path's shape,
// and Express decodes params again after matching.
export function decodePath(req: Request, _res: Response, next: NextFunction): void {
  const queryStart = req.url.indexOf('?');
  const path = queryStart === -1 ? req.url : req.url.slice(0, queryStart);
  const query = queryStart === -1 ? '' : req.url.slice(queryStart);

  try {
    const decoded = path
      .split(/(%2[fF5]|%3[fF]|%23)/)
      .map((part, i) => i % 2 ? part : decodeURIComponent(part))
      .join('');
    req.url = decoded + query;
  } catch {
    // Malformed encoding: leave the path alone and let Express handle it.
  }

  next();
}

export async function loadRoutes(app: Express, routesPath: string, logger: Logger = console): Promise<RouteInfo[]> {
  const resolved = await resolveRoutes(routesPath);
  app.use(decodePath);

  for (const { info, route } of resolved) {
    const urlPath = info.path;
    const middleware = route.middleware ?? [];

    try {
      // head goes before get, or Express answers HEAD with the get handler.
      // all goes last so it only catches methods the file doesn't define.
      if (route.head)   app.head(urlPath,   ...middleware, (req: Request, res: Response, next: NextFunction) => route.head!(req, res, next));
      if (route.get)    app.get(urlPath,    ...middleware, (req: Request, res: Response, next: NextFunction) => route.get!(req, res, next));
      if (route.post)   app.post(urlPath,   ...middleware, (req: Request, res: Response, next: NextFunction) => route.post!(req, res, next));
      if (route.put)    app.put(urlPath,    ...middleware, (req: Request, res: Response, next: NextFunction) => route.put!(req, res, next));
      if (route.patch)  app.patch(urlPath,  ...middleware, (req: Request, res: Response, next: NextFunction) => route.patch!(req, res, next));
      if (route.delete) app.delete(urlPath, ...middleware, (req: Request, res: Response, next: NextFunction) => route.delete!(req, res, next));
      if (route.options) app.options(urlPath, ...middleware, (req: Request, res: Response, next: NextFunction) => route.options!(req, res, next));
      if (route.all)    app.all(urlPath,    ...middleware, (req: Request, res: Response, next: NextFunction) => route.all!(req, res, next));
    } catch (err) {
      logger.error(`[Router] Invalid route file name: ${info.file}`);
      throw err;
    }

    logger.info(`[Router] Registered: ${urlPath}`);
  }

  return resolved.map(({ info }) => info);
}
