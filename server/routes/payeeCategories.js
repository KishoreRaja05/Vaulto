const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  listMappings,
  upsertMappings,
} = require('../controllers/payeeCategoryController');

router.use(protect);

router.get('/', listMappings);
router.post('/', upsertMappings);

module.exports = router;
