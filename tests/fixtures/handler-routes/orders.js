'use strict';

const { BadRequestError } = require('../../../src/handlers/errors');

// A callback-style save, as an older library might offer.
function legacySave(order, done) {
  setImmediate(() => done(order.quantity > 0 ? null : new BadRequestError('quantity must be at least 1')));
}

const route = {
  post: (req, res, next) => {
    legacySave(req.query, err => err ? next(err) : res.sendStatus(201));
  },
};

module.exports = { route };
