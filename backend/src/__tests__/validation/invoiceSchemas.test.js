const { invoiceSchema } = require('../../validation/schemas');

describe('Invoice Validation Schemas', () => {
  describe('invoiceSchema', () => {
    test('should validate a complete valid invoice payload', () => {
      const payload = {
        clientId: 1,
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
        taxRate: 8.25,
        dueDate: '2026-02-15',
        notes: 'Net 15 payment terms'
      };

      const { error } = invoiceSchema.validate(payload);
      expect(error).toBeUndefined();
    });

    test('should validate a minimal invoice payload with required fields only', () => {
      const payload = {
        clientId: 1,
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31'
      };

      const { error } = invoiceSchema.validate(payload);
      expect(error).toBeUndefined();
    });

    test('should allow taxRate of 0 and 100', () => {
      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 0
        }).error
      ).toBeUndefined();

      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 100
        }).error
      ).toBeUndefined();
    });

    test('should reject missing clientId', () => {
      const { error } = invoiceSchema.validate({
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31'
      });
      expect(error).toBeDefined();
    });

    test('should reject non-positive or non-integer clientId', () => {
      expect(
        invoiceSchema.validate({
          clientId: 0,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        }).error
      ).toBeDefined();

      expect(
        invoiceSchema.validate({
          clientId: -3,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        }).error
      ).toBeDefined();

      expect(
        invoiceSchema.validate({
          clientId: 1.5,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        }).error
      ).toBeDefined();
    });

    test('should reject missing periodStart or periodEnd', () => {
      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodEnd: '2026-01-31'
        }).error
      ).toBeDefined();

      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '2026-01-01'
        }).error
      ).toBeDefined();
    });

    test('should reject invalid date formats for periodStart and periodEnd', () => {
      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '01/01/2026',
          periodEnd: '2026-01-31'
        }).error
      ).toBeDefined();

      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '2026-01-01',
          periodEnd: 'not-a-date'
        }).error
      ).toBeDefined();
    });

    test('should reject negative taxRate or taxRate above 100', () => {
      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: -1
        }).error
      ).toBeDefined();

      expect(
        invoiceSchema.validate({
          clientId: 1,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 101
        }).error
      ).toBeDefined();
    });
  });
});
