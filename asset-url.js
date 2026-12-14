export function versionedAsset(path, digest) {
  return /^[0-9a-f]{64}$/.test(digest || '') ? path + '?v=' + digest : path;
}
