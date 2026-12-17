const Joi = require('joi');

const isoDateString = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .custom((value, helpers) => {
    const [year, month, day] = value.split('-').map(Number);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      d.getUTCFullYear() !== year ||
      d.getUTCMonth() + 1 !== month ||
      d.getUTCDate() !== day
    ) {
      return helpers.error('date.invalid');
    }
    return value;
  }, 'ISO date validation')
  .messages({
    'string.pattern.base': '{{#label}} must be in YYYY-MM-DD format',
    'date.invalid': '{{#label}} must be a valid calendar date'
  });

const clientSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  department: Joi.string().trim().max(255).optional().allow(''),
  email: Joi.string().trim().email().max(255).optional().allow(''),
  hourlyRate: Joi.number().positive().precision(2).optional().allow(null),
  currency: Joi.string().trim().length(3).pattern(/^[A-Z]{3}$/).optional().default('USD'),
  billingAddress: Joi.string().trim().max(1000).optional().allow('', null),
  taxId: Joi.string().trim().max(100).optional().allow('', null)
});

const workEntrySchema = Joi.object({
  clientId: Joi.number().integer().positive().required(),
  hours: Joi.number().positive().max(24).precision(2).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  date: Joi.date().iso().required()
});

const updateWorkEntrySchema = Joi.object({
  clientId: Joi.number().integer().positive().optional(),
  hours: Joi.number().positive().max(24).precision(2).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  date: Joi.date().iso().optional()
}).min(1); // At least one field must be provided

const updateClientSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  department: Joi.string().trim().max(255).optional().allow(''),
  email: Joi.string().trim().email().max(255).optional().allow(''),
  hourlyRate: Joi.number().positive().precision(2).optional().allow(null),
  currency: Joi.string().trim().length(3).pattern(/^[A-Z]{3}$/).optional(),
  billingAddress: Joi.string().trim().max(1000).optional().allow('', null),
  taxId: Joi.string().trim().max(100).optional().allow('', null)
}).min(1); // At least one field must be provided

const invoiceSchema = Joi.object({
  clientId: Joi.number().integer().positive().required(),
  periodStart: isoDateString.required(),
  periodEnd: isoDateString.required(),
  taxRate: Joi.number().min(0).max(100).precision(2).optional().default(0),
  dueDate: isoDateString.optional().allow(null),
  notes: Joi.string().trim().max(2000).optional().allow('', null)
}).custom((value, helpers) => {
  if (value.periodEnd < value.periodStart) {
    return helpers.error('any.invalid');
  }
  return value;
}).messages({
  'any.invalid': 'periodEnd must be greater than or equal to periodStart'
});

const updateInvoiceStatusSchema = Joi.object({
  status: Joi.string().valid('sent', 'paid', 'void').required()
}).unknown(false);

const emailSchema = Joi.object({
  email: Joi.string().email().required()
});

module.exports = {
  clientSchema,
  workEntrySchema,
  updateWorkEntrySchema,
  updateClientSchema,
  invoiceSchema,
  updateInvoiceStatusSchema,
  emailSchema
};
