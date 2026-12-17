import { ConfigService } from '@nestjs/config';
import { AdminCursor } from './admin-cursor';
describe('admin cursor scopes', () => {
  const cursor = new AdminCursor(
    new ConfigService({ VERIFICATION_CODE_PEPPER: 'test-pepper' }),
  );
  const row = { id: 'user', createdAt: new Date('2026-11-01T00:00:00Z') };
  const scope = JSON.stringify({
    resource: 'users',
    actorId: 'admin',
    filters: { q: 'David' },
  });
  it('round trips and binds the signing scope', () => {
    const token = cursor.encode(scope, row);
    expect(cursor.decode(scope, token)).toEqual(row);
    expect(() =>
      cursor.decode(scope.replace('admin', 'another-admin'), token),
    ).toThrow('Invalid pagination cursor');
  });
  it.each(['broken', 'a.b.c', 'a'.repeat(1001), 'e30.bad'])(
    'rejects malformed cursor %s',
    (token) => {
      expect(() => cursor.decode(scope, token)).toThrow(
        'Invalid pagination cursor',
      );
    },
  );
  it('rejects a modified signature', () => {
    const [value, signature] = cursor.encode(scope, row).split('.');
    const altered = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    expect(() => cursor.decode(scope, `${value}.${altered}`)).toThrow(
      'Invalid pagination cursor',
    );
  });
});
