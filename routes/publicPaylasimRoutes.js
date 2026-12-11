'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const c = require('../src/controllers/dokumanController');

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ hata: 'Çok fazla paylaşım isteği.', kod: 'RATE_LIMIT' }),
});

router.use(limiter);
router.get('/dokuman/:token', c.publicOpen);
router.post('/dokuman/:token', c.publicOpen);

module.exports = router;
