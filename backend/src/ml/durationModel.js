const fs = require('fs');
const path = require('path');

const DEFAULT_MODEL_PATH = path.resolve(__dirname, '../../../ml/artifacts/best/model.json');
const TOKEN_REGEX = /[\p{L}\p{N}_]{2,}/gu;

let cachedModel = null;

function getModelPath() {
  return process.env.ML_MODEL_PATH || DEFAULT_MODEL_PATH;
}

function isValidModelArtifact(artifact) {
  if (!artifact || typeof artifact !== 'object') {
    return false;
  }
  const { preprocessing, regressor, feature_metadata: meta } = artifact;
  if (!preprocessing || !preprocessing.one_hot || !preprocessing.tfidf) {
    return false;
  }
  if (!regressor || typeof regressor.type !== 'string') {
    return false;
  }
  if (!meta || !Number.isInteger(meta.n_features) || meta.n_features <= 0) {
    return false;
  }
  if (regressor.type === 'ridge') {
    return typeof regressor.intercept === 'number' && Array.isArray(regressor.coef);
  }
  if (regressor.type === 'random_forest') {
    return Array.isArray(regressor.trees) && regressor.trees.length > 0;
  }
  if (regressor.type === 'gradient_boosting') {
    return (
      typeof regressor.init_prediction === 'number' &&
      typeof regressor.learning_rate === 'number' &&
      Array.isArray(regressor.trees)
    );
  }
  return false;
}

function loadModel(modelPath = getModelPath()) {
  try {
    if (!modelPath || !fs.existsSync(modelPath)) {
      cachedModel = null;
      return null;
    }
    const raw = fs.readFileSync(modelPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!isValidModelArtifact(parsed)) {
      cachedModel = null;
      return null;
    }
    cachedModel = parsed;
    return cachedModel;
  } catch (err) {
    cachedModel = null;
    return null;
  }
}

function getLoadedModel() {
  return cachedModel;
}

function setLoadedModel(model) {
  cachedModel = isValidModelArtifact(model) ? model : null;
  return cachedModel;
}

function parseDateFeatures(dateStr) {
  const effective = dateStr || new Date().toISOString().slice(0, 10);
  const utcDate = new Date(`${effective}T00:00:00Z`);
  if (!Number.isFinite(utcDate.getTime())) {
    const now = new Date();
    return {
      dayOfWeek: (now.getUTCDay() + 6) % 7,
      month: now.getUTCMonth() + 1
    };
  }
  // Match pandas dt.dayofweek (Monday=0 .. Sunday=6) and dt.month (1 .. 12)
  return {
    dayOfWeek: (utcDate.getUTCDay() + 6) % 7,
    month: utcDate.getUTCMonth() + 1
  };
}

function tokenize(text, lowercase = true) {
  if (!text) {
    return [];
  }
  const normalized = lowercase ? String(text).toLowerCase() : String(text);
  return normalized.match(TOKEN_REGEX) || [];
}

function buildFeatureVector(input, model) {
  const { preprocessing, feature_metadata: meta } = model;
  const defaults = (meta && meta.defaults) || {};
  const defaultDepartment = defaults.client_department || 'unknown';
  const defaultCategory = defaults.category || 'uncategorized';

  const oneHot = preprocessing.one_hot;
  const tfidf = preprocessing.tfidf;

  const clientIds = oneHot.client_id || [];
  const departments = oneHot.client_department || [];
  const categories = oneHot.category || [];
  const vocab = tfidf.vocabulary || {};
  const idf = tfidf.idf || [];
  const vocabSize = idf.length;

  const totalLen = clientIds.length + departments.length + categories.length + 2 + vocabSize;
  const features = new Float64Array(totalLen);

  let offset = 0;

  const clientIdVal = input.clientId !== undefined && input.clientId !== null
    ? String(input.clientId)
    : String(input.client_id ?? '');
  const clientIdx = clientIds.indexOf(clientIdVal);
  if (clientIdx !== -1) {
    features[offset + clientIdx] = 1;
  }
  offset += clientIds.length;

  const rawDept = input.clientDepartment ?? input.client_department ?? '';
  const deptVal = String(rawDept).trim() || defaultDepartment;
  const deptIdx = departments.indexOf(deptVal);
  if (deptIdx !== -1) {
    features[offset + deptIdx] = 1;
  }
  offset += departments.length;

  const rawCategory = input.category ?? '';
  const categoryVal = String(rawCategory).trim() || defaultCategory;
  const catIdx = categories.indexOf(categoryVal);
  if (catIdx !== -1) {
    features[offset + catIdx] = 1;
  }
  offset += categories.length;

  const { dayOfWeek, month } = parseDateFeatures(input.date);
  features[offset] = dayOfWeek;
  features[offset + 1] = month;
  offset += 2;

  const combinedText = `${input.description || ''} ${input.summary || ''}`.trim();
  const tokens = tokenize(combinedText, tfidf.lowercase !== false);
  const counts = new Map();
  for (const token of tokens) {
    if (Object.prototype.hasOwnProperty.call(vocab, token)) {
      const colIdx = vocab[token];
      counts.set(colIdx, (counts.get(colIdx) || 0) + 1);
    }
  }

  let sumSq = 0;
  const weighted = [];
  for (const [colIdx, count] of counts.entries()) {
    const tf = tfidf.sublinear_tf ? 1 + Math.log(count) : count;
    const val = tfidf.use_idf !== false ? tf * idf[colIdx] : tf;
    weighted.push([colIdx, val]);
    sumSq += val * val;
  }

  const norm = tfidf.norm === 'l2' && sumSq > 0 ? Math.sqrt(sumSq) : 1;
  for (const [colIdx, val] of weighted) {
    features[offset + colIdx] = val / norm;
  }

  return features;
}

function evaluateTree(tree, features) {
  let node = 0;
  while (tree.children_left[node] !== -1) {
    const featIdx = tree.feature[node];
    const featVal = Math.fround(features[featIdx] || 0);
    node = featVal <= tree.threshold[node]
      ? tree.children_left[node]
      : tree.children_right[node];
  }
  return tree.value[node];
}

function evaluateRegressor(regressor, features) {
  if (regressor.type === 'ridge') {
    let sum = regressor.intercept;
    const coef = regressor.coef;
    const len = Math.min(coef.length, features.length);
    for (let i = 0; i < len; i += 1) {
      sum += coef[i] * features[i];
    }
    return sum;
  }

  if (regressor.type === 'random_forest') {
    let total = 0;
    for (const tree of regressor.trees) {
      total += evaluateTree(tree, features);
    }
    return total / regressor.trees.length;
  }

  if (regressor.type === 'gradient_boosting') {
    let pred = regressor.init_prediction;
    const lr = regressor.learning_rate;
    for (const tree of regressor.trees) {
      pred += lr * evaluateTree(tree, features);
    }
    return pred;
  }

  throw new Error(`Unsupported regressor type: ${regressor.type}`);
}

function predictRaw(input, model = cachedModel) {
  if (!model || !isValidModelArtifact(model)) {
    return null;
  }
  const features = buildFeatureVector(input, model);
  return evaluateRegressor(model.regressor, features);
}

function predictDuration(input, model = cachedModel) {
  const raw = predictRaw(input, model);
  if (raw === null || !Number.isFinite(raw)) {
    return null;
  }
  const clamped = Math.max(0, raw);
  return Math.round(clamped * 100) / 100;
}

// Load default/configured model at startup (non-fatal if missing).
loadModel();

module.exports = {
  DEFAULT_MODEL_PATH,
  getModelPath,
  loadModel,
  getLoadedModel,
  setLoadedModel,
  buildFeatureVector,
  evaluateTree,
  evaluateRegressor,
  predictRaw,
  predictDuration
};
