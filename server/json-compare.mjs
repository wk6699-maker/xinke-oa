// 判断两个值在「JSON 语义」下是否相等，且与对象键的书写顺序无关。
//
// 为什么不用 JSON.stringify 直接比：它把键序也算进结果，前端重建一遍对象
// （值全同、键序不同）就会被判成改动，进而被要求一项用户本没有的编辑权限，
// 或者整包保存被当成篡改拒绝。
//
// 为什么也不直接用 isDeepStrictEqual：它比 JSON 更严格——对象上一个值为
// undefined 的属性、数组里的 undefined、Date 与它对应的 ISO 字符串，它都判为
// 不同。而这些值经过一次 HTTP 往返本来就会按 JSON 规则归一（undefined 消失、
// Date 变字符串），用更严格的判定会把「原样回传」误判成改动。
//
// 所以这里做的是：先按 JSON 的规则把值归一（对象键递归排序、undefined 属性丢弃、
// 数组内 undefined 变 null、Date 走 toJSON），再比较序列化结果。
export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  if (typeof value.toJSON === 'function') return canonicalJson(value.toJSON());
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

export const jsonEqual = (left, right) => canonicalJson(left) === canonicalJson(right);
