import {
  execFile,
  type ChildProcess,
  type ExecFileOptions,
} from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

// 桌面运行时使用经过校验的原生二进制，不经 shell 解释用户输入。
export function execFilePlatform(
  file: string,
  args: readonly string[],
  options: ExecFileOptions = {},
) {
  if (/\.(?:cmd|bat)$/i.test(file))
    throw new Error("桌面运行时必须使用原生可执行文件");
  return execute(file, [...args], {
    windowsHide: true,
    ...options,
  }) as Promise<{
    stdout: string;
    stderr: string;
  }> & { child: ChildProcess };
}
