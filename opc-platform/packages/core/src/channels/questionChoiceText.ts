import type { ChatContentBlock } from '@opc/shared/domain';

/**
 * 问题卡片的候选答案在纯文本渠道（IM）里的展示：这些渠道没有可点击的卡片，
 * 只能把选项列出来让用户照着回。
 */
export function workflowChoiceLine(
  block: Extract<ChatContentBlock, { type: 'workflow' }>,
): string {
  if (!block.choice) return '';
  const labels = block.choice.options.map((option) => option.label).join(' / ');
  return `${block.choice.multi ? '可选（多选）' : '可选（单选）'}：${labels}`;
}
