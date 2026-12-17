import { Router } from 'express';

const router = Router();

// A file digest cannot establish price levels, symbols, or trend direction.
router.post('/analyze', (req, res) => {
  if (typeof req.body?.imageBase64 !== 'string' || !req.body.imageBase64) {
    return res.status(400).json({ success: false, error: 'Missing or invalid imageBase64 payload.' });
  }
  return res.status(503).json({
    success: false,
    error: 'Screenshot analysis is unavailable. No image analysis provider is configured.',
  });
});

export default router;
