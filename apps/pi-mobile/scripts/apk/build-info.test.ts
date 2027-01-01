import { expect, test } from 'bun:test';
import configure from '../../app.config';
import { buildInfo, requireCleanRevision } from './build-info';

test('one local timestamp and revision identify both the archived APK and native Android build', () => {
  const now = new Date(2027, 0, 3, 9, 4, 22);
  const info = buildInfo('abcdef1', now);
  expect(info.label).toBe('20270103-0904-abcdef1');
  expect(info.code).toBe(Math.floor(now.getTime() / 1000));
  expect(buildInfo('abcdef1', new Date(now.getTime() + 1000)).code).toBeGreaterThan(info.code);
  const prior = { label: process.env.PI_MOBILE_BUILD_LABEL, code: process.env.PI_MOBILE_BUILD_CODE };
  try {
    process.env.PI_MOBILE_BUILD_LABEL = info.label;
    process.env.PI_MOBILE_BUILD_CODE = String(info.code);
    const config = configure({
      config: { version: '0.1.0', android: { package: 'test.app' } },
      projectRoot: '/', staticConfigPath: '/app.json', packageJsonPath: '/package.json',
    });
    expect(config.android).toEqual({ version: '0.1.0-20270103-0904-abcdef1', versionCode: info.code, package: 'test.app' });
  } finally {
    if (prior.label === undefined) delete process.env.PI_MOBILE_BUILD_LABEL;
    else process.env.PI_MOBILE_BUILD_LABEL = prior.label;
    if (prior.code === undefined) delete process.env.PI_MOBILE_BUILD_CODE;
    else process.env.PI_MOBILE_BUILD_CODE = prior.code;
  }
});

test('distribution refuses missing, dirty or changed source even if the build itself succeeded', () => {
  expect(requireCleanRevision('abcdef1')).toBe('abcdef1');
  expect(() => requireCleanRevision('local')).toThrow('clean Git');
  expect(() => requireCleanRevision('abcdef1-dirty')).toThrow('clean Git');
  expect(() => requireCleanRevision('abcdef2', 'abcdef1')).toThrow('clean Git');
});
