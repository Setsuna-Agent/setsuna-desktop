/**
 * sharp 0.35 的预编译 libvips 与 Electron 的 Linux 运行时符号不兼容。
 *
 * 在 ELECTRON_RUN_AS_NODE 下解码真实图片会直接 segfault，连同 runtime 进程一起退出，
 * 表现为「看图后整个 turn 被取消」。Ubuntu 26.04 与 Arch 均可复现，
 * 调整 sharp.concurrency / sharp.cache 无效，因此 Linux 上不加载原生图片编解码器。
 *
 * 判断带上 Electron 运行时条件：标准 Node（单元测试、脚本）里 sharp 在 Linux 上是正常的。
 */
export const nativeImageCodecAvailable = process.platform !== 'linux' || !('electron' in process.versions);
