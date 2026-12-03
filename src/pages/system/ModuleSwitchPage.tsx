import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, App, Button, Space, Switch, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { CheckCircleOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons'
import { countModuleLeaves } from '@/config/menu'
import { usePermission } from '@/hooks/usePermission'
import { fetchModules, saveModules, type ModuleItem } from '@/services/modules'
import { useModules } from '@/store/modules'

/** 模块启用：系统级开关，控制业务域是否在 BS 端显示并是否允许调用其接口 */
export default function ModuleSwitchPage() {
  const { message, modal } = App.useApp()
  const { has } = usePermission()
  const { refresh } = useModules()
  const [rows, setRows] = useState<ModuleItem[]>([])
  const [origin, setOrigin] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  const canUpdate = has('system:module:update')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await fetchModules()
      setRows(result.items)
      setOrigin(Object.fromEntries(result.items.map((item) => [item.moduleKey, item.enabled])))
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载模块开关失败')
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void load()
  }, [load])

  const changed = useMemo(
    () => rows.filter((row) => row.enabled !== origin[row.moduleKey]),
    [rows, origin],
  )

  const persist = useCallback(
    async (items: Array<{ moduleKey: string; enabled: boolean }>) => {
      setSaving(true)
      try {
        await saveModules(items)
        await refresh()
        await load()
        message.success('模块开关已保存，菜单与接口即刻按新配置生效')
      } catch (error) {
        message.error(error instanceof Error ? error.message : '保存模块开关失败')
      } finally {
        setSaving(false)
      }
    },
    [load, message, refresh],
  )

  const handleSave = () => {
    if (changed.length === 0) {
      message.info('模块状态没有变化')
      return
    }
    const summary = changed
      .map(
        (row) =>
          `${row.moduleName}：${origin[row.moduleKey] ? '启用' : '停用'} → ${row.enabled ? '启用' : '停用'}`,
      )
      .join('；')
    modal.confirm({
      title: '确认保存模块开关？',
      content: `${summary}。停用后该模块的菜单、搜索与页签会立即隐藏，相关接口返回“模块未启用”；已有数据不会被删除，重新启用即可恢复。`,
      okText: '保存',
      cancelText: '取消',
      onOk: () =>
        persist(changed.map((row) => ({ moduleKey: row.moduleKey, enabled: row.enabled }))),
    })
  }

  const handleEnableAll = () => {
    const disabled = rows.filter((row) => !row.enabled)
    if (disabled.length === 0) {
      message.info('所有模块均已启用')
      return
    }
    modal.confirm({
      title: '确认启用全部模块？',
      content: `将启用 ${disabled.map((row) => row.moduleName).join('、')}，对应菜单会立即恢复显示。`,
      okText: '全部启用',
      onOk: () => persist(rows.map((row) => ({ moduleKey: row.moduleKey, enabled: true }))),
    })
  }

  const columns: ColumnsType<ModuleItem> = [
    {
      title: '模块',
      dataIndex: 'moduleName',
      width: 200,
      render: (_, row) => (
        <div>
          <strong>{row.moduleName}</strong>
          <div className="card-muted">{row.moduleKey}</div>
        </div>
      ),
    },
    {
      title: 'CS 子系统',
      dataIndex: 'csSystemNo',
      width: 110,
      render: (value) => value || '—',
    },
    {
      title: '影响菜单',
      width: 100,
      render: (_, row) => `${countModuleLeaves(row.moduleKey)} 个`,
    },
    {
      title: '说明',
      dataIndex: 'remark',
      ellipsis: true,
    },
    {
      title: '状态',
      width: 170,
      render: (_, row) => (
        <Space size={8}>
          <Switch
            size="small"
            checked={row.enabled}
            disabled={!canUpdate || row.isCore}
            onChange={(checked) =>
              setRows((previous) =>
                previous.map((item) =>
                  item.moduleKey === row.moduleKey ? { ...item, enabled: checked } : item,
                ),
              )
            }
          />
          <span>{row.enabled ? '已启用' : '已停用'}</span>
          {row.isCore ? <Tag color="blue">核心</Tag> : null}
        </Space>
      ),
    },
    {
      title: '最近修改',
      width: 210,
      render: (_, row) =>
        row.updateTime ? (
          <div>
            {row.updateTime}
            <div className="card-muted">{row.updateUser ?? '—'}</div>
          </div>
        ) : (
          <span className="card-muted">—</span>
        ),
    },
  ]

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message="模块启用控制整个业务域是否在 BS 端可用"
          description="停用后，侧边菜单、顶栏业务域、全局搜索和页签会同步隐藏，直接访问地址显示“模块未启用”，相关接口也会被后端拦截。停用只改开关，不删除任何数据，也不影响 CS 客户端与硬件通讯服务。开关保存在服务端，保存后对所有用户生效。"
        />

        <div className="system-toolbar">
          <Space wrap>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!canUpdate || changed.length === 0}
              onClick={handleSave}
            >
              保存开关
            </Button>
            <Button
              icon={<CheckCircleOutlined />}
              disabled={!canUpdate || saving || rows.every((row) => row.enabled)}
              onClick={handleEnableAll}
            >
              全部启用
            </Button>
            <Button icon={<ReloadOutlined />} disabled={saving} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
          <span className="card-muted" style={{ marginLeft: 'auto' }}>
            {changed.length > 0 ? `有 ${changed.length} 项待保存` : '当前没有未保存的修改'}
          </span>
        </div>

        <Table
          rowKey="moduleKey"
          size="middle"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={false}
        />
      </section>
    </div>
  )
}
