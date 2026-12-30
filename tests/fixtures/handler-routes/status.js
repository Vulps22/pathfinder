'use strict';

const route = {
  get: (req, res) => {
    res.json({ status: 'up' });
  },
};

module.exports = { route };
