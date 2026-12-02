import { describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/api';
import { errorMessage } from './admin-api';

describe('errorMessage', () => {
  it('says a field problem once when it is also the main message', () => {
    const one = new ApiError(400, 'VALIDATION_ERROR', 'Bold marks come in pairs', [
      { path: 'hints[0]', message: 'Bold marks come in pairs' },
    ]);
    expect(errorMessage(one, 'x')).toBe('Bold marks come in pairs');
    const two = new ApiError(400, 'VALIDATION_ERROR', 'Invalid term', [
      { path: 'text', message: 'Text is required' },
      { path: 'hints[0]', message: 'Bold marks come in pairs' },
    ]);
    expect(errorMessage(two, 'x')).toBe('Invalid term: Text is required; Bold marks come in pairs');
    expect(errorMessage(new Error('boom'), 'Something went wrong')).toBe('Something went wrong');
  });
});
