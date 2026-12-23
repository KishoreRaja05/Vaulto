const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { categorize } = require('../controllers/mlController');

router.use(protect);

router.post('/categorize', categorize);

module.exports = router;
