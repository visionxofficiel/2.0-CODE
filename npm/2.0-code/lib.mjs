export function releasePlatform(platform, arch) {
  if (!["win32", "linux", "darwin"].includes(platform)) {
    throw new Error(`2code ne prend pas encore en charge la plateforme npm « ${platform} ».`)
  }
  if (!["x64", "arm64"].includes(arch)) {
    throw new Error(`2code ne prend pas encore en charge l’architecture npm « ${arch} ».`)
  }
  return `${platform === "win32" ? "windows" : platform}-${arch}`
}

export function releaseAssetName(version, platform, arch) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("Version npm invalide.")
  return `2.0-code-v${version}-${releasePlatform(platform, arch)}.tar.gz`
}

export function expectedChecksum(checksums, assetName) {
  for (const line of checksums.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/)
    if (match?.[2] === assetName) return match[1].toLowerCase()
  }
  throw new Error(`Checksum SHA-256 absent pour ${assetName}.`)
}

export function installedBinaryName(platform) {
  return platform === "win32" ? "2.0-code.exe" : "2.0-code"
}
