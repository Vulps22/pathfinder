'use strict';

const route = {
  get: async (req, res) => {
    res.status(200).json({ params: req.params });
  },
};

module.exports = { route };
