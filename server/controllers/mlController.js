// Optional ML suggestions. The browser never calls vaulto-ai directly; this
// proxy forwards the authenticated user's request with the internal key.
const ML_TIMEOUT_MS = 4000;

const getAiMlUrl = () => {
  const raw = String(process.env.AI_SERVICE_URL || '').trim();
  if (!raw) return '';
  try {
    return `${new URL(raw).origin}/api/v1/ml/categorize`;
  } catch {
    return '';
  }
};

const categorize = async (req, res) => {
  const noPrediction = { category: null, confidence: 0 };
  const description = String(req.body?.description ?? '').trim().slice(0, 200);
  const url = getAiMlUrl();
  const internalKey = String(process.env.INTERNAL_API_KEY || '').trim();

  if (!description || !url || !internalKey) return res.json(noPrediction);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ML_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Key': internalKey,
      },
      body: JSON.stringify({ description, user_id: req.user.id }),
      signal: controller.signal,
    });
    // 401/403 means the internal key is wrong or a browser got through; treat
    // it exactly like downtime so the import silently keeps "Other".
    if (response.status === 401 || response.status === 403 || !response.ok) {
      return res.json(noPrediction);
    }

    const payload = await response.json();
    const category = String(payload?.predicted_category ?? '').trim();
    const confidence = Number(payload?.confidence ?? 0);
    if (!category || category.toLowerCase() === 'other' || !Number.isFinite(confidence)) {
      return res.json(noPrediction);
    }
    return res.json({ category, confidence });
  } catch {
    // A cold Render service or a slow model must never hold up an import.
    return res.json(noPrediction);
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = { categorize };
