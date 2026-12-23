'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  useForm,
  type DefaultValues,
  type FieldPath,
  type FieldValues,
  type UseFormSetError,
} from 'react-hook-form';
import { z } from 'zod';
import { ApiProblem } from './api';
import { parseCents } from './format';

export const MONEY_HINT = 'In dollars, for example 125 or 125.50.';

/** A dollar amount typed in a form, read as integer cents. */
export const moneyField = z
  .string()
  .trim()
  .transform((value, context) => {
    const cents = parseCents(value);
    if (cents === null) {
      context.addIssue({ code: 'custom', message: MONEY_HINT });
      return z.NEVER;
    }
    return cents;
  });

/** Text a person must type, trimmed. */
export const requiredText = (max: number, message: string) =>
  z.string().trim().min(1, message).max(max, `Use at most ${max} characters.`);

/** Text that may be left blank; blank becomes null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((value) => value || null);

/**
 * A dialog form checked with zod before it is sent. The schema reads the typed strings and gives
 * the request body, so the form and the API agree on every rule the form can check.
 */
export function useDialogForm<Values extends FieldValues, Output>(
  schema: z.ZodType<Output, Values>,
  defaultValues: DefaultValues<Values>,
) {
  return useForm<Values, unknown, Output>({ resolver: zodResolver(schema), defaultValues });
}

/** Which request paths the server names belong to which form fields. */
export type IssueFields<Values extends FieldValues> = Readonly<Record<string, FieldPath<Values>>>;

/** Puts the server's field problems on the fields they belong to. */
export function showServerIssues<Values extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<Values>,
  fields: IssueFields<Values>,
): void {
  if (!(error instanceof ApiProblem)) return;
  for (const { path, message } of error.problem.issues ?? []) {
    const field = fields[path];
    if (field) setError(field, { message });
  }
}

/**
 * The error to show above the buttons: none when every problem the server named is already shown
 * on its field, so the same message never appears twice.
 */
export function formLevelError<Values extends FieldValues>(
  error: Error | null,
  fields: IssueFields<Values>,
): Error | null {
  if (!(error instanceof ApiProblem)) return error;
  const issues = error.problem.issues ?? [];
  return issues.length > 0 && issues.every((issue) => fields[issue.path]) ? null : error;
}
