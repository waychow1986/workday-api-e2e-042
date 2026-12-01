// 端到端用例的环境：访问地址与测试身份都从环境变量取；缺少时直接失败并写明缺哪个变量名（不输出值）。
export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`缺少环境变量 ${name}`);
  return v;
}

export const baseURL = (): string => requireEnv('AIDH_SERVICE_WORKDAY_URL').replace(/\/+$/, '');
export const maintainer = () => ({
  account: requireEnv('AIDH_SECRET_E2E_MAINTAINER_ACCOUNT'),
  password: requireEnv('AIDH_SECRET_E2E_MAINTAINER_PASSWORD'),
});
export const nonMaintainer = () => ({
  account: requireEnv('AIDH_SECRET_E2E_NON_MAINTAINER_ACCOUNT'),
  password: requireEnv('AIDH_SECRET_E2E_NON_MAINTAINER_PASSWORD'),
});
export const freshInstance = (): boolean => process.env.E2E_FRESH_INSTANCE === '1';
