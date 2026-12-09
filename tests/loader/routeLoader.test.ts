import express from 'express';
import request from 'supertest';
import { join } from 'path';
import { toUrlPath, sortRoutes, loadRoutes, listRoutes, decodePath } from '../../src/loader/routeLoader';

const FIXTURES = join(__dirname, '../fixtures/routes');
const INVALID_FIXTURES = join(__dirname, '../fixtures/invalid-routes');
const SPECIAL_FIXTURES = join(__dirname, '../fixtures/special-routes');

describe('toUrlPath', () => {
  it('converts a simple file path to a URL', () => {
    expect(toUrlPath('api/v1/ping')).toBe('/api/v1/ping');
  });

  it('converts [param] segments to :param', () => {
    expect(toUrlPath('api/v1/item/[id]')).toBe('/api/v1/item/:id');
  });

  it('converts index to the parent path', () => {
    expect(toUrlPath('api/v1/item/index')).toBe('/api/v1/item');
  });

  it('converts a bare index to root', () => {
    expect(toUrlPath('index')).toBe('/');
  });

  it('handles nested [param]/action paths', () => {
    expect(toUrlPath('api/v1/item/[id]/action')).toBe('/api/v1/item/:id/action');
  });

  it('handles Windows-style backslash separators', () => {
    expect(toUrlPath('api\\v1\\item\\[id]')).toBe('/api/v1/item/:id');
  });

  it('escapes Express route syntax in static file names', () => {
    expect(toUrlPath('c++')).toBe('/c\\+\\+');
    expect(toUrlPath('about(us)')).toBe('/about\\(us\\)');
    expect(toUrlPath('feed{rss}')).toBe('/feed\\{rss\\}');
    expect(toUrlPath('user:info')).toBe('/user\\:info');
    expect(toUrlPath('star*')).toBe('/star\\*');
    expect(toUrlPath('why?!')).toBe('/why\\?\\!');
  });

  it('converts [param] placeholders inside a segment', () => {
    expect(toUrlPath('feeds/[slug].xml')).toBe('/feeds/:slug.xml');
    expect(toUrlPath('files/[name].[ext]')).toBe('/files/:name.:ext');
  });

  it('escapes brackets that are not a [param] placeholder', () => {
    expect(toUrlPath('odd]name')).toBe('/odd\\]name');
    expect(toUrlPath('empty[]')).toBe('/empty\\[\\]');
  });
});

describe('sortRoutes', () => {
  it('places static routes before dynamic ones', () => {
    const routes = [
      { urlPath: '/api/v1/item/:id', filePath: '', dynamicSegments: 1 },
      { urlPath: '/api/v1/item/random', filePath: '', dynamicSegments: 0 },
    ];
    const sorted = sortRoutes(routes);
    expect(sorted[0].urlPath).toBe('/api/v1/item/random');
    expect(sorted[1].urlPath).toBe('/api/v1/item/:id');
  });

  it('places more-specific dynamic routes first when segment counts match', () => {
    const routes = [
      { urlPath: '/api/v1/item/:id', filePath: '', dynamicSegments: 1 },
      { urlPath: '/api/v1/:type/action', filePath: '', dynamicSegments: 1 },
    ];
    const sorted = sortRoutes(routes);
    // /api/v1/item/:id has its first dynamic segment later → more specific → registered first
    expect(sorted[0].urlPath).toBe('/api/v1/item/:id');
  });

  it('does not mutate the original array', () => {
    const routes = [
      { urlPath: '/api/v1/item/:id', filePath: '', dynamicSegments: 1 },
      { urlPath: '/api/v1/item/random', filePath: '', dynamicSegments: 0 },
    ];
    const original = [...routes];
    sortRoutes(routes);
    expect(routes).toEqual(original);
  });
});

describe('loadRoutes (integration)', () => {
  it('registers GET /api/v1/ping from ping.js fixture', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).get('/api/v1/ping');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pong: true });
  });

  it('registers GET /api/v1/item from item/index.js fixture', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).get('/api/v1/item');
    expect(res.status).toBe(200);
  });

  it('registers POST /api/v1/item from item/index.js fixture', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).post('/api/v1/item');
    expect(res.status).toBe(201);
  });

  it('registers GET /api/v1/item/random before GET /api/v1/item/:id', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).get('/api/v1/item/random');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ random: true });
  });

  it('registers GET /api/v1/item/:id with param', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).get('/api/v1/item/42');
    expect(res.status).toBe(200);
    expect(res.body.id).toBe('42');
  });

  it('registers PATCH and DELETE on /api/v1/item/:id', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const patch = await request(app).patch('/api/v1/item/42');
    expect(patch.status).toBe(200);
    const del = await request(app).delete('/api/v1/item/42');
    expect(del.status).toBe(204);
  });

  it('registers HEAD ahead of GET so the head handler answers HEAD requests', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).head('/api/v1/methods');
    expect(res.status).toBe(200);
    expect(res.headers['x-handler']).toBe('head');
  });

  it('registers OPTIONS', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).options('/api/v1/methods');
    expect(res.status).toBe(204);
    expect(res.headers['allow']).toBe('GET, HEAD, OPTIONS');
  });

  it('lets a specific method win over all', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).get('/api/v1/catch-all');
    expect(res.body).toEqual({ handler: 'get' });
  });

  it('sends methods the file does not define to all', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).put('/api/v1/catch-all');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ handler: 'all', method: 'PUT' });
  });

  it('registers POST /api/v1/item/:id/action', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).post('/api/v1/item/99/action');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ action: true, id: '99' });
  });

  it('applies route-level middleware', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const res = await request(app).get('/api/v1/middleware-route');
    expect(res.status).toBe(200);
    expect(res.body.middlewareRan).toBe(true);
  });

  it('passes errors thrown by async handlers to Express error handling', async () => {
    const app = express();
    await loadRoutes(app, FIXTURES);
    const errorHandler = jest.fn((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: err.message });
    });
    app.use(errorHandler);

    const res = await request(app).get('/api/v1/error');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'handler failed' });
    expect(errorHandler).toHaveBeenCalledTimes(1);
  });

  it('throws a clear error naming the file when a route file has no exports', async () => {
    const app = express();
    const file = join(INVALID_FIXTURES, 'no-export', 'users.js');
    await expect(loadRoutes(app, join(INVALID_FIXTURES, 'no-export')))
      .rejects.toThrow(`Route file ${file} must export a \`route\` object`);
  });

  it('throws a clear error when a route file exports handlers without the `route` wrapper', async () => {
    const app = express();
    const file = join(INVALID_FIXTURES, 'default-export', 'users.js');
    await expect(loadRoutes(app, join(INVALID_FIXTURES, 'default-export')))
      .rejects.toThrow(`Route file ${file} must export a \`route\` object`);
  });
});

describe('loadRoutes with special characters in file names (#45)', () => {
  let app: express.Express;

  beforeAll(async () => {
    app = express();
    await loadRoutes(app, SPECIAL_FIXTURES);
  });

  it.each([
    ['/c++', {}],
    ['/about(us)', {}],
    ['/feed{rss}', {}],
    ['/feed%7Brss%7D', {}],
    ['/c%2B%2B', {}],
    ['/feeds/news.xml', { slug: 'news' }],
    ['/files/report.pdf', { name: 'report', ext: 'pdf' }],
  ])('serves %s', async (path, params) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ params });
  });

  it('serves a static file name before a [param] one in the same folder', async () => {
    const res = await request(app).get('/feeds/latest.xml');
    expect(res.body).toEqual({ params: {} });
  });

  it('decodes params once', async () => {
    const res = await request(app).get('/feeds/caf%C3%A9%2025%25.xml');
    expect(res.body).toEqual({ params: { slug: 'café 25%' } });
  });

  it('keeps an encoded slash inside one segment', async () => {
    const res = await request(app).get('/files/a%2Fb.pdf');
    expect(res.body).toEqual({ params: { name: 'a/b', ext: 'pdf' } });
    expect((await request(app).get('/feeds%2Fnews.xml')).status).toBe(404);
  });

  it('leaves the query string encoded', () => {
    const req = { url: '/c%2B%2B?q=%7B%26' } as express.Request;
    const next = jest.fn();
    decodePath(req, {} as express.Response, next);
    expect(req.url).toBe('/c++?q=%7B%26');
    expect(next).toHaveBeenCalled();
  });

  it('leaves malformed encoding for Express to handle', async () => {
    const res = await request(app).get('/feeds/%E0%A4%A.xml');
    expect(res.status).toBe(400);
  });

  it('matches + literally, not as a repeat', async () => {
    const res = await request(app).get('/cc');
    expect(res.status).toBe(404);
  });

  it('logs the route file and rethrows when Express rejects its name', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(loadRoutes(express(), join(INVALID_FIXTURES, 'bad-param'))).rejects.toThrow(TypeError);
    expect(spy).toHaveBeenCalledWith('[Router] Invalid route file name: [1st].js');
    spy.mockRestore();
  });

  it('sends the invalid file name error to the given logger', async () => {
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    await expect(loadRoutes(express(), join(INVALID_FIXTURES, 'bad-param'), logger)).rejects.toThrow(TypeError);
    expect(logger.error).toHaveBeenCalledWith('[Router] Invalid route file name: [1st].js');
  });
});

describe('listRoutes', () => {
  it('lists each route file with its path, methods and source file', async () => {
    const routes = await listRoutes(FIXTURES);
    expect(routes).toContainEqual({
      path: '/api/v1/item/:id',
      methods: ['GET', 'PATCH', 'DELETE'],
      file: 'api/v1/item/[id].js',
    });
    expect(routes).toContainEqual({
      path: '/api/v1/item',
      methods: ['GET', 'POST'],
      file: 'api/v1/item/index.js',
    });
  });

  it('lists head, options and all', async () => {
    const routes = await listRoutes(FIXTURES);
    expect(routes).toContainEqual({
      path: '/api/v1/methods',
      methods: ['GET', 'HEAD', 'OPTIONS'],
      file: 'api/v1/methods.js',
    });
    expect(routes).toContainEqual({
      path: '/api/v1/catch-all',
      methods: ['GET', 'ALL'],
      file: 'api/v1/catch-all.js',
    });
  });

  it('lists routes in registration order', async () => {
    const paths = (await listRoutes(FIXTURES)).map(r => r.path);
    expect(paths.indexOf('/api/v1/item/random')).toBeLessThan(paths.indexOf('/api/v1/item/:id'));
  });

  it('matches what loadRoutes registers', async () => {
    const app = express();
    const registered = await loadRoutes(app, FIXTURES);
    expect(registered).toEqual(await listRoutes(FIXTURES));
  });
});
