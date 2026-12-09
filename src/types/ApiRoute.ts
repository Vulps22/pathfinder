import { Request, Response, NextFunction, RequestHandler } from 'express';

export type Middleware = RequestHandler;

type RouteHandler = (req: Request, res: Response, next: NextFunction) => void | Promise<void>;

export interface ApiRoute {
  middleware?: Middleware[];
  get?:     RouteHandler;
  post?:    RouteHandler;
  put?:     RouteHandler;
  patch?:   RouteHandler;
  delete?:  RouteHandler;
  head?:    RouteHandler;
  options?: RouteHandler;
  all?:     RouteHandler; // any method the file doesn't define
}

export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'ALL';

export interface RouteInfo {
  path:    string;        // Express path, e.g. /api/v1/item/:id
  methods: RouteMethod[]; // methods the route file defines
  file:    string;        // route file, relative to routesPath
}
