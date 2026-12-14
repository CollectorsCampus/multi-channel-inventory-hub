import { BadRequestException } from '@nestjs/common';
import type { CompareScope } from './compare';

export function parseScope(scope: string | undefined): CompareScope {
  const resolved = scope === undefined || scope === '' ? 'non-singles' : scope;
  if (resolved !== 'non-singles' && resolved !== 'all') {
    throw new BadRequestException('"scope" must be "non-singles" or "all".');
  }
  return resolved;
}

/** A filename is only ever displayed, but it still comes from outside. */
export function cleanFilename(filename: string | undefined): string {
  return (filename ?? 'export.csv').replace(/[^\w.\- ]+/g, '').slice(0, 120) || 'export.csv';
}
