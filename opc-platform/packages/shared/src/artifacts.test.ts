import { describe, expect, it } from 'vitest';
import { partitionTaskArtifacts } from './artifacts';

function classify(paths: string[], declared: string[] = []) {
  const files = paths.map((relPath) => ({ relPath }));
  const outputs = declared.map((path) => ({ kind: 'file' as const, path, description: path }));
  const result = partitionTaskArtifacts(files, outputs);
  expect(result.intermediate.length + result.deliverables.length).toBe(files.length);
  return result.deliverables.map((file) => file.relPath);
}

describe('任务交付物分类', () => {
  it('历史任务没有规范目录时保留普通文档和媒体，排除脚本、缓存和过程截图', () => {
    const final = ['报告.pdf', '数据.csv', 'out/封面.png', 'video.mp4', '素材.zip'];
    expect(
      classify([
        ...final,
        'build.py',
        'process.mjs',
        'helper.PS1',
        'run.sh',
        'debug.log',
        'raw_data.json',
        'chart_preview.png',
        'screenshot_001.png',
        'tmp/sample.pdf',
        './WORK\\draft.xlsx',
        'browser/shot.png',
        'cache/__pycache__/parser.pyc',
        '.cache/a.png',
        '~$报告.xlsx',
      ]),
    ).toEqual(final);
  });

  it('仅有辅助文件时保持空列表，输出目录里也排除过程文件', () => {
    expect(
      classify(['generate.py', 'output/helper.js', 'outputs/tmp/a.pdf', 'output/test.png']),
    ).toEqual([]);
  });

  it('优先保留声明的脚本和截图，以及规范目录里的其他交付文件', () => {
    const final = ['outputs/test.py', 'browser/shot.png', 'output/报告.pdf'];
    expect(
      classify([...final, 'draft.csv', 'temp/log.txt'], ['./output\\test.py', 'browser/shot.png']),
    ).toEqual(final);
  });

  it('同名候选有歧义时不把辅助脚本误当成明确交付', () => {
    expect(classify(['src/a.js', 'tools/a.js'], ['output/a.js'])).toEqual([]);
    expect(classify(['src/a.js'], ['output/a.js'])).toEqual(['src/a.js']);
  });

  it('不会在交付物被删除后把过程数据补进产出库', () => {
    expect(classify(['data.json', 'chart.png'], ['output/report.pdf'])).toEqual([]);
  });
});
