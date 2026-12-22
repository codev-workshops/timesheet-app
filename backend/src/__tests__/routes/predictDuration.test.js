const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const predictDurationRoutes = require('../../routes/predictDuration');
const { errorHandler } = require('../../middleware/errorHandler');
const { getDatabase } = require('../../database/init');
const { loadModel, setLoadedModel } = require('../../ml/durationModel');

jest.mock('../../database/init');

const app = express();
app.use(express.json());
app.use('/api/predict-duration', predictDurationRoutes);
app.use(errorHandler);

function createFixtureModel(regressorOverride) {
  // Feature layout:
  // client_id: ['1', '2'] (2)
  // client_department: ['Engineering', 'unknown'] (2)
  // category: ['development', 'meeting', 'uncategorized'] (3)
  // date: [day_of_week, month] (2)
  // tfidf: { api: 0, review: 1 } (2)
  // Total = 11 features
  return {
    version: '1.0',
    model: regressorOverride ? regressorOverride.type : 'ridge',
    hyperparameters: {},
    feature_metadata: {
      order: [
        'one_hot:client_id',
        'one_hot:client_department',
        'one_hot:category',
        'date:day_of_week',
        'date:month',
        'tfidf:text'
      ],
      n_features: 11,
      defaults: {
        client_department: 'unknown',
        category: 'uncategorized'
      }
    },
    preprocessing: {
      one_hot: {
        client_id: ['1', '2'],
        client_department: ['Engineering', 'unknown'],
        category: ['development', 'meeting', 'uncategorized']
      },
      tfidf: {
        vocabulary: { api: 0, review: 1 },
        idf: [1.5, 2.0],
        lowercase: true,
        token_pattern: '(?u)\\b\\w\\w+\\b',
        norm: 'l2',
        use_idf: true,
        smooth_idf: true,
        sublinear_tf: false
      }
    },
    regressor: regressorOverride || {
      type: 'ridge',
      intercept: 1.0,
      coef: [0.5, 0.2, 0.4, 0.0, 2.0, 0.3, 0.1, 0.05, 0.02, 0.75, 0.25]
    }
  };
}

describe('GET /api/predict-duration', () => {
  let mockDb;
  let tmpDir;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'predict-duration-test-'));
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mockDb = {
      get: jest.fn((sql, params, cb) => {
        if (sql.includes('FROM users')) {
          return cb(null, { email: params[0] });
        }
        if (sql.includes('FROM clients')) {
          return cb(null, { department: 'Engineering' });
        }
        return cb(null, null);
      }),
      run: jest.fn((sql, params, cb) => cb(null))
    };
    getDatabase.mockReturnValue(mockDb);
    setLoadedModel(null);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('returns 401 when unauthenticated', async () => {
    const res = await request(app).get('/api/predict-duration?clientId=1');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'User email required in x-user-email header' });
  });

  test('returns 400 when clientId is missing or invalid', async () => {
    const missingRes = await request(app)
      .get('/api/predict-duration')
      .set('x-user-email', 'user@example.com');
    expect(missingRes.status).toBe(400);
    expect(missingRes.body.error).toBe('Validation error');

    const invalidRes = await request(app)
      .get('/api/predict-duration?clientId=abc')
      .set('x-user-email', 'user@example.com');
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.error).toBe('Validation error');

    const negativeRes = await request(app)
      .get('/api/predict-duration?clientId=-3')
      .set('x-user-email', 'user@example.com');
    expect(negativeRes.status).toBe(400);
    expect(negativeRes.body.error).toBe('Validation error');
  });

  test('returns 400 when date is invalid', async () => {
    const res = await request(app)
      .get('/api/predict-duration?clientId=1&date=2025-02-30')
      .set('x-user-email', 'user@example.com');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation error');
  });

  test('returns 503 when no model artifact is loaded', async () => {
    const missingPath = path.join(tmpDir, 'does-not-exist.json');
    expect(loadModel(missingPath)).toBeNull();

    const res = await request(app)
      .get('/api/predict-duration?clientId=1&category=development&description=Build+API')
      .set('x-user-email', 'user@example.com');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Model not available' });
  });

  test('returns 200 with estimatedHours: null when loaded model returns null prediction', async () => {
    setLoadedModel(createFixtureModel({ type: 'ridge', intercept: Number.NaN, coef: [] }));

    const res = await request(app)
      .get('/api/predict-duration?clientId=1&category=development')
      .set('x-user-email', 'user@example.com');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ estimatedHours: null });
  });

  test('returns 200 with estimatedHours rounded to 2 decimals for fixture ridge model.json', async () => {
    const fixturePath = path.join(tmpDir, 'ridge-model.json');
    fs.writeFileSync(fixturePath, JSON.stringify(createFixtureModel()), 'utf8');
    expect(loadModel(fixturePath)).not.toBeNull();

    // 2025-06-04 is Wednesday -> day_of_week = 2, month = 6
    // Expected raw:
    // intercept(1.0) + client_id=1(0.5) + dept=Engineering(0.4) + cat=development(2.0)
    // + dow=2*0.05(0.1) + month=6*0.02(0.12) + tfidf('api' only -> l2 norm 1.0)*0.75(0.75)
    // = 4.87
    const res = await request(app)
      .get('/api/predict-duration')
      .query({
        clientId: 1,
        category: 'development',
        description: 'Build API endpoint',
        date: '2025-06-04'
      })
      .set('x-user-email', 'user@example.com');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ estimatedHours: 4.87 });
  });

  test('supports random_forest and gradient_boosting fixture models and optional date default', async () => {
    const rfModel = createFixtureModel({
      type: 'random_forest',
      trees: [
        {
          feature: [4, -2, -2],
          threshold: [0.5, -2.0, -2.0],
          children_left: [1, -1, -1],
          children_right: [2, -1, -1],
          value: [2.5, 1.25, 4.333]
        },
        {
          feature: [-2],
          threshold: [-2.0],
          children_left: [-1],
          children_right: [-1],
          value: [3.667]
        }
      ]
    });
    const rfPath = path.join(tmpDir, 'rf-model.json');
    fs.writeFileSync(rfPath, JSON.stringify(rfModel), 'utf8');
    expect(loadModel(rfPath)).not.toBeNull();

    const rfRes = await request(app)
      .get('/api/predict-duration?clientId=1&category=development')
      .set('x-user-email', 'user@example.com');
    expect(rfRes.status).toBe(200);
    expect(rfRes.body).toEqual({ estimatedHours: 4 });

    const gbModel = createFixtureModel({
      type: 'gradient_boosting',
      init_prediction: 2.0,
      learning_rate: 0.5,
      trees: [
        {
          feature: [4, -2, -2],
          threshold: [0.5, -2.0, -2.0],
          children_left: [1, -1, -1],
          children_right: [2, -1, -1],
          value: [0.0, -0.5, 1.234]
        }
      ]
    });
    const gbPath = path.join(tmpDir, 'gb-model.json');
    fs.writeFileSync(gbPath, JSON.stringify(gbModel), 'utf8');
    expect(loadModel(gbPath)).not.toBeNull();

    const gbRes = await request(app)
      .get('/api/predict-duration?clientId=1&category=development')
      .set('x-user-email', 'user@example.com');
    expect(gbRes.status).toBe(200);
    // 2.0 + 0.5 * 1.234 = 2.617 -> 2.62
    expect(gbRes.body).toEqual({ estimatedHours: 2.62 });
  });
});
