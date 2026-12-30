import express from 'express';
import request from 'supertest';
import { join } from 'path';
import { ApiRoute, BadRequestError, errorHandler } from '../../src';
import { loadRoutes } from '../../src/loader/routeLoader';

const FIXTURES = join(__dirname, '../fixtures/handler-routes');

// ts-jest type-checks this file, so these fail the suite if the handler type narrows again.
export const typed: ApiRoute = {
  get: (req, res) => { res.json({ status: 'up' }); },
  post: (req, res, next) => { next(new BadRequestError('quantity must be at least 1')); },
  put: async (req, res) => { res.sendStatus(204); },
};

describe('ApiRoute handlers (#10)', () => {
  let app: express.Express;

  beforeAll(async () => {
    app = express();
    await loadRoutes(app, FIXTURES);
    app.use(errorHandler);
  });

  it('serves a sync handler', async () => {
    const res = await request(app).get('/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'up' });
  });

  it('passes next to the handler so it can forward errors', async () => {
    const res = await request(app).post('/orders?quantity=0');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'quantity must be at least 1' });
  });

  it('lets a callback-style handler respond normally', async () => {
    const res = await request(app).post('/orders?quantity=2');
    expect(res.status).toBe(201);
  });
});
