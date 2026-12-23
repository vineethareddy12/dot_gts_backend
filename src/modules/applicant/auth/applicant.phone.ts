import { z } from 'zod';

/** Phone numbers are stored as strings: preserve country codes and leading zeroes. */
export const isApplicantPhone = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length <= 24 &&
  /^\+?[0-9 .()-]+$/.test(value.trim()) &&
  /^\d{7,15}$/.test(value.replace(/\D/g, ''));

export const applicantPhoneSchema = z.string().trim().max(24).refine(isApplicantPhone, 'Enter a valid phone number (7 to 15 digits).');
