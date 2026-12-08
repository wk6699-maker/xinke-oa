/**
 * 公司信息密码字段的 AES-256-GCM 加解密（票 07）。
 *
 * 抽成独立模块是为了让运行时（server.mjs）和一次性重加密脚本
 * （scripts/reencrypt-company-info.mjs）共用同一份密文格式定义。
 * 格式若两处各写一份，重加密脚本就会和线上写入的格式悄悄分叉，
 * 而这种分叉只有在生产数据解不开时才会暴露。
 *
 * 密钥来源只有环境变量 COMPANY_INFO_ENCRYPTION_KEY。历史上这里有一个硬编码兜底
 * "xinke-oa-company-info-change-me"，它随源码一起公开，等于没有加密；票 07 已移除。
 * 缺失时 resolveEncryptionKey 抛错，由调用方决定怎么退出。
 */
import { createCipheriv, createDecipheriv, createHash, randomUUID } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const CIPHER_PREFIX = 'enc$';

/**
 * 已废弃的公开兜底。只保留给重加密脚本解密存量数据，
 * 运行时不得再用它加密——那等于把兜底永久留在代码里，只是换了个位置。
 */
export const LEGACY_FALLBACK_SECRET = 'xinke-oa-company-info-change-me';

export const ENV_KEY = 'COMPANY_INFO_ENCRYPTION_KEY';

export const KEY_GENERATION_COMMAND =
  'node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'hex\'))"';

/**
 * 「看起来像示例值」的形态。拦这一类而不是拦某一个具体字符串：否则下一个
 * 往 .env.example 里写占位值的人照样能绕过——`change-me-generate-a-real-32-byte-secret`
 * 就是这么混进来的，它通过了旧的全部检查，服务器照常启动，然后拿一把随仓库
 * 公开的密钥去加密生产数据。
 *
 * 真实密钥是 64 位十六进制，不会以 change-me 开头、不含尖括号、也不会全是 x，
 * 所以这些模式不会误伤正常部署。
 */
export const PLACEHOLDER_PATTERNS = [
  /^change-me/i, // change-me、change-me-generate-a-real-32-byte-secret
  /^replace-me/i,
  /^your[-_]/i, // your-key、your_secret
  /<.*>/, // <generate-a-real-key>
  /^x+$/i, // xxx、xxxx
];

export const deriveKey = secret => createHash('sha256').update(secret).digest();

export const isCiphertext = value => String(value || '').startsWith(CIPHER_PREFIX);

/**
 * 读取并校验密钥。四种情况都算未配置：
 * - 变量不存在；
 * - 只有空白（`KEY=` 或 `KEY=   ` 是部署时最常见的漏配形态）；
 * - 值等于那个公开兜底——这是最危险的，因为「配了」却等于没配，不如直接拒绝启动；
 * - 值是示例占位形态（见 PLACEHOLDER_PATTERNS）——`cp .env.example .env` 之后
 *   拿一个随仓库公开的占位值启动，比缺密钥更糟：启动成功、没有告警，加密形同虚设。
 */
export function resolveEncryptionKey(env = process.env) {
  const secret = String(env[ENV_KEY] || '').trim();
  if (!secret) {
    throw new Error(
      `${ENV_KEY} is not set. Company information passwords cannot be encrypted or decrypted without it. ` +
        `Generate a key with: ${KEY_GENERATION_COMMAND}`,
    );
  }
  if (secret === LEGACY_FALLBACK_SECRET) {
    throw new Error(
      `${ENV_KEY} is still the public fallback value "${LEGACY_FALLBACK_SECRET}". ` +
        `That value ships in the source tree, so it provides no confidentiality. Set a real secret. ` +
        `Generate one with: ${KEY_GENERATION_COMMAND}`,
    );
  }
  if (PLACEHOLDER_PATTERNS.some(pattern => pattern.test(secret))) {
    throw new Error(
      `${ENV_KEY} is still a placeholder value ("${secret}"). ` +
        `Placeholders ship in the repository, so they provide no confidentiality. Set a real secret. ` +
        `Generate one with: ${KEY_GENERATION_COMMAND}`,
    );
  }
  return deriveKey(secret);
}

export function encryptWith(key, value) {
  if (!value) return '';
  const iv = Buffer.from(randomUUID().replaceAll('-', '').slice(0, 24), 'hex');
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `${CIPHER_PREFIX}${iv.toString('base64url')}$${cipher.getAuthTag().toString('base64url')}$${encrypted.toString('base64url')}`;
}

/** 非密文原样返回：老数据里可能有明文密码，兼容它们是调用方的既有行为。 */
export function decryptWith(key, value) {
  if (!isCiphertext(value)) return String(value || '');
  const [, ivText, tagText, dataText] = String(value).split('$');
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64url')), decipher.final()]).toString('utf8');
}

/**
 * 绑定一把密钥，返回 server.mjs 直接使用的两个函数。
 * 已加密的值再加密会变成二次加密（解开得到的是另一段密文），所以 encrypt 保留幂等判断。
 */
export function createCompanyInfoCipher(key) {
  return {
    encrypt: value => {
      if (!value) return '';
      if (isCiphertext(value)) return String(value);
      return encryptWith(key, value);
    },
    decrypt: value => decryptWith(key, value),
  };
}
