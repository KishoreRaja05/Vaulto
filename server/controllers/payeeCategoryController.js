const supabase = require('../utils/supabase');

// Payee keys are normalised on both sides so a mapping survives different
// casing / spacing in future statements.
const normalizePayee = (value) =>
  String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const listMappings = async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('PayeeCategory')
      .select('payee, category')
      .eq('userId', req.user.id);
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
};

// Accepts one mapping or an array. Dedupe by payee here as well as on the
// client: ON CONFLICT DO UPDATE cannot affect the same row twice in one query.
const upsertMappings = async (req, res) => {
  const incoming = Array.isArray(req.body) ? req.body : [req.body];
  const byPayee = new Map();

  incoming.forEach((item) => {
    const payee = normalizePayee(item?.payee);
    const category = String(item?.category ?? '').trim();
    // Never learn "payee -> Other"; a cleared category is not a preference.
    if (!payee || !category || category.toLowerCase() === 'other') return;
    byPayee.set(payee, {
      userId: req.user.id,
      payee,
      category,
      updatedAt: new Date().toISOString(),
    });
  });

  const rows = Array.from(byPayee.values());
  if (!rows.length) return res.json({ saved: [] });

  try {
    const { data, error } = await supabase
      .from('PayeeCategory')
      .upsert(rows, { onConflict: 'userId,payee' })
      .select('payee, category');
    if (error) throw error;
    res.json({
      saved: data || rows.map(({ payee, category }) => ({ payee, category })),
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
};

module.exports = { listMappings, upsertMappings };
