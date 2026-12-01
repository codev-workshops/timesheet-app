const Joi = require('joi');

const clientSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  department: Joi.string().trim().max(255).optional().allow(''),
  email: Joi.string().trim().email().max(255).optional().allow('')
});

const predictionModelVersionSchema = Joi.string()
  .trim()
  .min(1)
  .max(64)
  .pattern(/^[a-z0-9][a-z0-9._-]*$/)
  .messages({ '*': 'Model version must be 1 to 64 lowercase letters, digits, dots, underscores or hyphens, starting with a letter or digit' });

const predictionFields = {
  predictedHours: Joi.number().strict().min(0.25).max(24).multiple(0.25).allow(null)
    .messages({ '*': '"predictedHours" must be a multiple of 0.25 from 0.25 to 24' }),
  predictionModelVersion: predictionModelVersionSchema.allow(null)
};

function validatePredictionPair(value, helpers) {
  const { predictedHours, predictionModelVersion } = value;
  if ((predictedHours === undefined) !== (predictionModelVersion === undefined)
      || (predictedHours === null) !== (predictionModelVersion === null)) {
    return helpers.message('Provide both "predictedHours" and "predictionModelVersion", or set both to null');
  }
  return value;
}

const workEntrySchema = Joi.object({
  clientId: Joi.number().integer().positive().required(),
  hours: Joi.number().positive().max(24).precision(2).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  date: Joi.date().iso().required(),
  ...predictionFields
}).custom(validatePredictionPair);

const updateWorkEntrySchema = Joi.object({
  clientId: Joi.number().integer().positive().optional(),
  hours: Joi.number().positive().max(24).precision(2).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  date: Joi.date().iso().optional(),
  ...predictionFields
}).min(1).custom(validatePredictionPair); // At least one field must be provided

const predictionAccuracyQuerySchema = Joi.array().max(1).items(
  Joi.array().ordered(
    Joi.valid('modelVersion').messages({ 'any.only': 'Only "modelVersion" may be supplied' }),
    predictionModelVersionSchema
  )
).messages({ 'array.max': 'Supply "modelVersion" no more than once' });

const updateClientSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  department: Joi.string().trim().max(255).optional().allow(''),
  email: Joi.string().trim().email().max(255).optional().allow('')
}).min(1); // At least one field must be provided

const emailSchema = Joi.object({
  email: Joi.string().email().required()
});

function isRealCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

const predictionDurationSchema = Joi.object({
  description: Joi.string()
    .required()
    .custom((value, helpers) => {
      const trimmed = value.trim();
      if (trimmed.length < 1 || trimmed.length > 1000) {
        return helpers.error('any.invalid');
      }
      return value;
    }),
  clientId: Joi.number()
    .custom((value, helpers) => {
      if (!Number.isSafeInteger(value) || value < 1) {
        return helpers.error('any.invalid');
      }
      return value;
    })
    .allow(null)
    .optional(),
  date: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .custom((value, helpers) => {
      if (!isRealCalendarDate(value)) {
        return helpers.error('any.invalid');
      }
      return value;
    })
    .allow(null)
    .optional()
})
  .unknown(false)
  .prefs({ convert: false, abortEarly: true });

module.exports = {
  clientSchema,
  workEntrySchema,
  updateWorkEntrySchema,
  updateClientSchema,
  emailSchema,
  predictionAccuracyQuerySchema,
  predictionDurationSchema,
  isRealCalendarDate
};
