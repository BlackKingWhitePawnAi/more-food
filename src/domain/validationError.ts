/** A predictable, explicit domain validation refusal. Keep this in the pure
 * domain layer; diagnostics use its stable name and never read its message. */
export class DomainValidationError extends Error {
  override name='ValidationError'
}
