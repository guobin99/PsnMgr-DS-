import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Button, Empty, Space, Spin, Tag, Tooltip, TreeSelect, Typography } from 'antd';
import { DownOutlined, EyeInvisibleOutlined, EyeOutlined, PictureOutlined } from '@ant-design/icons';
import { fetchWarePhotoUrl } from '@/services/consume';
import { fetchCardDeptTree } from '@/services/card';
import type { CardDeptNode } from '@/types/card';

/** 页面标题 + 说明，十个基础资料页统一版式（与卡务 maint-header 一致的观感） */
export function ConsumePageHeader({
  title,
  description,
  extra,
}: {
  title: string;
  description: string;
  extra?: ReactNode;
}) {
  const lines = useMemo(() => description.split('\n').filter(Boolean), [description]);
  return (
    <div className="consume-header">
      <div className="consume-header-main">
        <Typography.Title level={5} style={{ margin: 0 }}>
          {title}
        </Typography.Title>
        {lines.map((line) => (
          <Typography.Text key={line} type="secondary" className="consume-header-desc">
            {line}
          </Typography.Text>
        ))}
      </div>
      {extra ? <div className="consume-header-extra">{extra}</div> : null}
    </div>
  );
}

/** 启停标签：基础资料所有表都有 BS_Is_Enable，口径一致 */
export function enabledTag(enabled: boolean, enableText = '启用', disableText = '停用') {
  return enabled ? <Tag color="green">{enableText}</Tag> : <Tag color="default">{disableText}</Tag>;
}

export function formatTime(value?: string | null): string {
  if (!value) return '-';
  return value.replace('T', ' ').slice(0, 19);
}

export function formatMinute(value?: string | null): string {
  if (!value) return '-';
  return value.replace('T', ' ').slice(0, 16);
}

export function formatDate(value?: string | null): string {
  if (!value) return '-';
  return value.replace('T', ' ').slice(0, 10);
}

export function money(value?: number | null): string {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function intText(value?: number | null): string {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('zh-CN');
}

/** 消费模式码：与系统参数 ST_SysParam.MODE_SF 一致
 *  0 记次 / 1 记份 / 2 键值 / 3 金额 / 4 菜谱 / 5 时长 / 6 自定义单价 / 255 餐别模式。
 *  实际下拉选项由后端按 MODE_SF 返回（见 modeOptions / modeCapabilities）；此表仅作展示兜底。 */
export const CONSUME_MODE_LABEL: Record<number, string> = {
  0: '记次',
  1: '记份',
  2: '键值',
  3: '金额',
  4: '菜谱',
  5: '时长',
  6: '自定义单价',
  255: '餐别模式',
};

/** MODE_SF 默认全集（参数缺失时兜底） */
export const CONSUME_MODE_VALUES: number[] = [0, 1, 2, 3, 4, 5, 6, 255];

/** 机型可用消费模式：严格对齐 CS uMocSetSF.pas fnCheckBeforePost。
 *  4/10 → [0,1,3,6]；5/7 → [0,3,4,6]；6/9 → 除 5 外全部；1/2/3/8/11 不限制。
 *  sfValues 为当前 MODE_SF 值集，交集后避免参数删掉的模式仍可选。 */
export function allowedModeValues(useType?: number | null, sfValues?: number[]): number[] {
  const values = sfValues && sfValues.length > 0 ? sfValues : CONSUME_MODE_VALUES;
  const code = Number(useType ?? 0);
  let rule: number[];
  if (code === 4 || code === 10) rule = [0, 1, 3, 6];
  else if (code === 5 || code === 7) rule = [0, 3, 4, 6];
  else if (code === 6 || code === 9) rule = CONSUME_MODE_VALUES.filter((v) => v !== 5);
  else rule = CONSUME_MODE_VALUES;
  return values.filter((v) => rule.includes(v));
}

export function consumeModeText(code?: number | null): string {
  if (code === null || code === undefined) return '-';
  return CONSUME_MODE_LABEL[code] ?? `模式${code}`;
}

export function consumeModeTag(code?: number | null) {
  const color = code === 2 ? 'purple' : code === 3 ? 'blue' : code === 1 ? 'cyan'
    : code === 4 ? 'green' : code === 5 ? 'gold' : code === 6 ? 'geekblue' : code === 255 ? 'default' : 'default';
  return <Tag color={color}>{consumeModeText(code)}</Tag>;
}

/** 机型：KQ_UseType 1–11（文档 11.4，uMocSet.pas 第 125 行下拉字符串确证）。
 *  2–11 为生物识别管辖范围，4 是人脸 F5501/F5502（不支持按人操作）。 */
export const CONSUME_USE_TYPES: Array<{ value: number; label: string; bio: boolean }> = [
  { value: 1, label: 'IC/ID', bio: false },
  { value: 2, label: '人脸 F5503', bio: true },
  { value: 3, label: '人脸 F5504', bio: true },
  { value: 4, label: '人脸 F5501/F5502', bio: true },
  { value: 5, label: '人脸 F2201/F2202', bio: true },
  { value: 6, label: '人脸 5506', bio: true },
  { value: 7, label: '人脸 2203', bio: true },
  { value: 8, label: '手持机 5589', bio: true },
  { value: 9, label: '5550', bio: true },
  { value: 10, label: '掌静脉 P5201/P5202', bio: true },
  { value: 11, label: '掌静脉 5550P', bio: true },
];

export function useTypeLabel(code?: number | null): string {
  if (code === null || code === undefined) return '-';
  return CONSUME_USE_TYPES.find((item) => item.value === code)?.label ?? `机型 ${code}`;
}

/** 下发状态：0 待发 / 1 下发中 / 2 成功 / 3 失败 / 4 取消 / 5 待人工 */
export const SYNC_STATUS_META: Record<number, { text: string; color: string }> = {
  0: { text: '待下发', color: 'default' },
  1: { text: '下发中', color: 'processing' },
  2: { text: '已成功', color: 'green' },
  3: { text: '下发失败', color: 'red' },
  4: { text: '已取消', color: 'default' },
  5: { text: '待人工', color: 'gold' },
};

export function SyncStatusTag({ status }: { status?: number | null }) {
  const meta = SYNC_STATUS_META[status ?? 0] ?? { text: `状态 ${status}`, color: 'default' };
  return <Tag color={meta.color}>{meta.text}</Tag>;
}

/** 星期名：1=周一 … 7=周日，与 XF_WareInWeek.Ware_Week 一致 */
export const WEEK_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const photoCache = new Map<number, string>();

/** 菜品/商品图片：接口需鉴权，用 Blob 拉取后转对象地址；无图时给占位 */
export function WareThumb({ wareId, hasPhoto, size = 48 }: { wareId: number; hasPhoto?: number | null; size?: number }) {
  const present = Number(hasPhoto ?? 0) > 0;
  const [url, setUrl] = useState<string | undefined>(() => photoCache.get(wareId));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!present) {
      setUrl(undefined);
      return;
    }
    const cached = photoCache.get(wareId);
    if (cached) {
      setUrl(cached);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchWarePhotoUrl(wareId)
      .then((value) => {
        photoCache.set(wareId, value);
        if (!cancelled) setUrl(value);
      })
      .catch(() => {
        if (!cancelled) setUrl(undefined);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [wareId, present]);

  const style = { width: size, height: size } as const;
  if (!present) {
    return (
      <div className="consume-thumb is-empty" style={style}>
        <PictureOutlined />
      </div>
    );
  }
  if (loading && !url) {
    return (
      <div className="consume-thumb" style={style}>
        <Spin size="small" />
      </div>
    );
  }
  if (!url) {
    return (
      <div className="consume-thumb is-empty" style={style}>
        <PictureOutlined />
      </div>
    );
  }
  return <img className="consume-thumb" style={style} src={url} alt="图片" />;
}

/** 上传后清缓存，保证马上看到新图 */
export function invalidateWarePhoto(wareId: number) {
  const url = photoCache.get(wareId);
  if (url) URL.revokeObjectURL(url);
  photoCache.delete(wareId);
}

/** 空态提示：统一用 simple 图，避免大图占位 */
export function ConsumeEmpty({ text }: { text: string }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text} />;
}

/** 顶部提示条：用于「只提示不阻断」的弱校验结论（时段重叠、键位缺号、重复排布等） */
export function ConsumeHint({ items, type = 'warning' }: { items: Array<string | null | undefined>; type?: 'warning' | 'info' | 'success' }) {
  const lines = items.filter((item): item is string => Boolean(item && item.trim()));
  if (lines.length === 0) return null;
  return (
    <Alert
      type={type}
      showIcon
      className="consume-hint"
      message={
        <Space direction="vertical" size={2}>
          {lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </Space>
      }
    />
  );
}

type DeptTreeNode = { value: number; title: string; children?: DeptTreeNode[] };

function isDeptDisabled(node: CardDeptNode): boolean {
  return node.isDel === true || node.disabled === true;
}

/** 部门扁平表转 TreeSelect 树（与个人帐户页 buildDeptOptions 一致）。 */
function buildDeptTree(nodes: CardDeptNode[]): DeptTreeNode[] {
  const map = new Map<number, DeptTreeNode>();
  nodes.forEach((node) => {
    const name = node.deptName ?? `部门 ${node.deptId}`;
    map.set(node.deptId, {
      value: node.deptId,
      title: isDeptDisabled(node) ? `${name}（已停用）` : name,
    });
  });
  const roots: DeptTreeNode[] = [];
  nodes.forEach((node) => {
    const current = map.get(node.deptId)!;
    const parent = node.parentId != null ? map.get(node.parentId) : null;
    if (parent && parent !== current) {
      (parent.children ??= []).push(current);
    } else {
      roots.push(current);
    }
  });
  return roots;
}

/**
 * 消费业务部门筛选：TreeSelect 选择部门，选中后回传 deptNo（部门编号）。
 * 后端按 Dept_No LIKE 'deptNo%' 过滤，自动包含所有下级部门；不选（undefined）即全公司。
 * 默认隐藏已停用部门，可在下拉框中勾选「显示已停用的部门」；停用部门仍可被选中以查询历史流水。
 */
export function ConsumeDeptSelect({
  value,
  onChange,
  width = 180,
  allowClear = true,
}: {
  value?: number | null;
  onChange?: (deptId: number | null, deptNo: string | undefined) => void;
  width?: number;
  allowClear?: boolean;
}) {
  const [nodes, setNodes] = useState<CardDeptNode[]>([]);
  const [showDisabled, setShowDisabled] = useState(false);
  useEffect(() => {
    fetchCardDeptTree(true)
      .then((list) => setNodes(list ?? []))
      .catch(() => setNodes([]));
  }, []);
  const disabledCount = useMemo(() => nodes.filter(isDeptDisabled).length, [nodes]);
  // 隐藏停用部门时保留当前选中项，避免下拉框里的值显示为空
  const visibleNodes = useMemo(
    () => nodes.filter((node) => showDisabled || node.deptId === value || !isDeptDisabled(node)),
    [nodes, showDisabled, value],
  );
  const treeData = useMemo(() => buildDeptTree(visibleNodes), [visibleNodes]);
  const byId = useMemo(() => new Map(nodes.map((node) => [node.deptId, node])), [nodes]);
  const handleChange = (next: number | null) => {
    const deptNo = next != null ? (byId.get(next)?.deptNo ?? undefined) : undefined;
    onChange?.(next, deptNo);
  };
  return (
    <TreeSelect
      allowClear={allowClear}
      showSearch
      style={{ width }}
      placeholder="全部部门（含下级）"
      value={value ?? undefined}
      onChange={handleChange}
      treeData={treeData}
      treeNodeFilterProp="title"
      dropdownStyle={{ maxHeight: 400, overflow: 'auto' }}
      className="consume-dept-select"
      suffixIcon={
        <>
          <Tooltip
            title={
              disabledCount === 0
                ? '暂无已停用部门'
                : showDisabled
                  ? `已显示 ${disabledCount} 个停用部门，点击隐藏`
                  : `已隐藏 ${disabledCount} 个停用部门，点击显示`
            }
          >
            {/* 箭头容器默认 pointer-events:none，包一层 span 恢复按钮点击 */}
            <span
              style={{ display: 'inline-flex', pointerEvents: 'auto' }}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <Button
                type={showDisabled ? 'link' : 'text'}
                size="small"
                aria-label={showDisabled ? '隐藏已停用的部门' : '显示已停用的部门'}
                disabled={disabledCount === 0}
                icon={showDisabled ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                onClick={() => setShowDisabled((prev) => !prev)}
              />
            </span>
          </Tooltip>
          <DownOutlined />
        </>
      }
    />
  );
}
