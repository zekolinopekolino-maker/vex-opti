export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^Error:\s*/, '')
      .trim()
  }
  return String(error).trim() || 'Something went wrong.'
}

export function isTypedConfirmation(value: string, phrase: string): boolean {
  return value.trim().toUpperCase() === phrase.trim().toUpperCase()
}
