import sodium from "libsodium-wrappers";
import { zipSync, strToU8 } from "fflate";
import { parse, stringify } from "yaml";
export { parse, stringify };
export function archive(files) {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])),
  );
}
export async function seal(value, key) {
  await sodium.ready;
  const bytes = sodium.from_string(value);
  try {
    return sodium.to_base64(
      sodium.crypto_box_seal(
        bytes,
        sodium.from_base64(key, sodium.base64_variants.ORIGINAL),
      ),
      sodium.base64_variants.ORIGINAL,
    );
  } finally {
    sodium.memzero(bytes);
  }
}
