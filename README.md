# NodeGet SingBox Panel

NodeGet Dashboard 扩展，用于在节点上安装和管理 sing-box 配置。

## 支持

- 添加 VLESS Reality / HTTP2 Reality
- 按需安装独立 Xray，添加 VLESS + XHTTP 入站，支持 REALITY 直连和证书 TLS 接入
- 添加 VLESS、VMess、Trojan 的 WS / H2 / gRPC / HTTPUpgrade 等常见组合
- 添加 Shadowsocks、TUIC、Hysteria2、AnyTLS、SOCKS
- 为单个入站设置下一跳节点 URI，并按入站独立路由
- 更改端口、UUID、密码、域名和 SNI
- 查看 URI 信息
- 使用 RealiTLScanner + RealityChecker 筛选 Reality 目标
- 安全升级到 sing-box 官方最新稳定版
- 删除配置

## 安装

1. 下载安装包。
2. 在 NodeGet Dashboard 的扩展管理里上传 zip。
3. 打开 `sing-box 配置管理`。

## 权限

- 列出可见节点 UUID
- 读取节点名称元数据
- 下发并查询 `execute` 任务

## 节点侧

- 需要目标节点具备 `root` 权限或免密 `sudo`
- 支持 systemd 与 Alpine/OpenRC 节点
- Alpine 使用 sing-box 官方 musl 压缩包安装，不再依赖 release `.apk`
- 升级时校验 GitHub 官方资产 SHA-256，并按官方 1.14 迁移规则转换旧配置后交给新版本检查
- 二进制、配置替换或重启失败时会同时回滚；无法等价转换的条件规则会停止升级
- 配置写入 `/etc/sing-box/config.json`
- 下一跳节点支持 SOCKS5、HTTP(S)、Shadowsocks、VLESS、VMess、Trojan、TUIC、Hysteria2 和 AnyTLS URI
- 域名形式的下一跳使用 sing-box 1.14 `domain_resolver`，默认优先 IPv4 并保留 IPv6 回退
- 下一跳 URI 中的凭据会写入 sing-box 配置和 `/etc/nodeget-singbox-panel/nodeget.json`，文件权限为 `0600`
- 添加或删除入站时保留现有配置的其他部分，并备份为 `/etc/sing-box/config.json.bak`
- 升级前的配置备份为 `/etc/sing-box/config.json.nodeget-pre-upgrade.bak`
- 已存在的 systemd/OpenRC `sing-box` 服务定义不会被面板覆盖
- “移除面板配置”只删除面板管理的入站、下一跳出站/路由和端口跳跃，不卸载程序或删除其他配置
- 在面板手动启动或重启 sing-box 前，用节点上的内核检查面板配置，校验成功后再操作服务。参考 [sing-box runbook](https://github.com/CatEacc/vps-singbox-runbook/blob/1ca154c98d1f9b93da4d7ae0604228cc441e8c08/singbox.sh#L1969)。
- XHTTP 使用独立的 `nodeget-xray` 服务（systemd / OpenRC），不接管系统已有 Xray
- VLESS Reality 密钥在添加配置时由面板本地生成
- 新建 REALITY 入站时可手动输入域名、直接粘贴 URL 自动提取域名，或展开“候选 / 测速”面板按机房地区筛选并并发测速、一键推荐最快可用目标。面板内置 35 个纯源站兜底清单并支持一键同步上游每日巡检结果（浏览器直连优先，失败时自动经当前节点代拉并本地缓存），同时根据节点名称预选地区，通过节点的 Python 3 或 curl 检查所填端口的证书、TLS 1.3、HTTP/2、HTTP 跳转与常见公共 CDN 响应头，按节点缓存各候选的连通状态与建连耗时。地区按站点归类，实际连接取决于节点的 DNS 和线路。候选来源见 [runbook 的分地区巡检表](https://github.com/CatEacc/vps-xray-runbook/blob/main/SNI_STATUS.md)。
- Reality 目标筛选会在节点 cache 目录下载 RealiTLScanner 和 RealityChecker
- Reality 目标筛选只对用户输入的目标运行，不会自动生成扫描范围

## 开发

### XHTTP 配置

- 固定服务端基线 [Xray v26.10.21](https://github.com/XTLS/Xray-core/releases/tag/v26.10.21)，客户端联调基线 [Mihomo v1.19.33](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.33)；不代表兼容所有历史或后续版本
- **直连 VPS** 选 `VLESS-XHTTP-REALITY (Xray)`，使用 HTTP/2 和 `stream-one`，默认随机端口 10000–65500。
- **通过 CDN 或 HTTPS 反代接入** 选 `VLESS-XHTTP-TLS (Xray)`，使用 `packet-up`，默认端口 2053，可按入口改为 443 等端口。地址填客户端访问的入口域名或 IP，SNI 填代理域名，Host 留空时沿用 SNI。节点上须已有与回源域名匹配的证书链和私钥，表单填写两者的绝对路径。CDN 需将该路径的 GET、POST 转发到 Xray 的 HTTPS 端口，并允许流式响应。部署方式参考 [Xray runbook](https://github.com/CatEacc/vps-xray-runbook/blob/83ef184940a873d95d4f411ce59cc3d16952a9ec/README.md#L660-L684)。
- 两种模式均支持 IPv4/IPv6 监听，出站域名优先 IPv4 并保留 IPv6 回退。
- 默认启用 XHTTP 原生 TCP 多路复用（XMUX），多个代理请求通过 HTTP/2 共用 TCP 连接。URI 使用 `extra.xmux`，Mihomo YAML 使用 `xhttp-opts.reuse-settings`；连接池目标为 3 条，复用时长配置为 1800–3000 秒，具体轮换由客户端核心执行。采用固定 Xray 基线的连接数和寿命设置，不叠加 Mux.Cool 或 smux。Mihomo 文档指出请求次数计数不严谨，因此两种导出均不设置该项。依据：[Xray 默认设置](https://github.com/XTLS/Xray-core/blob/v26.10.21/infra/conf/transport_method.go#L460)、[Mihomo 复用设置](https://wiki.metacubex.one/config/proxies/transport/#xhttp-optsreuse-settings)
- 复用由客户端配置控制，现有 XHTTP 入站无需重新部署；更新面板后重新复制 URI 或导出 YAML 并导入客户端即可
- XHTTP 入站均使用本机出站，当前支持范围为单入口、HTTP/2 客户端和原生 XMUX。
- 支持添加/编辑/删除、读取、开机自启/启动/停止/重启、独立更新到兼容基线；不会静默跟随 `latest`
- 提供 VLESS URI 和 Mihomo YAML；客户端导入器可能丢失 XHTTP 参数，应核对 `type=xhttp`、对应的 mode、`alpn=h2`、`extra.xmux`、path、Host 和 SNI。REALITY 还需核对公钥和 Short ID。sing-box 格式会明确拒绝包含 XHTTP 的导出
- 此 Xray 基线的 REALITY 要求新的密钥交换，Mihomo 默认会移除它以兼容旧服务端。REALITY 导出会显式设置 `reality-opts.support-x25519mlkem768: true`，URI 对应 `support-x25519mlkem768=true`；不可省略，否则可能回落到普通证书校验并连接失败。依据：[Xray REALITY 实现](https://github.com/XTLS/REALITY/blob/83f621788ca8/tls.go)、[Mihomo REALITY 选项](https://github.com/MetaCubeX/mihomo/blob/v1.19.33/adapter/outbound/reality.go)、[URI 转换实现](https://github.com/MetaCubeX/mihomo/blob/v1.19.33/common/convert/v.go)
- 面板专属二进制 `/usr/local/lib/nodeget-singbox-panel/xray`；配置和元数据分别为 `/etc/nodeget-singbox-panel/xray/config.json`、`nodeget.json`，目录 `0700`、配置 `0600`
- 安装/更新下载官方固定标签的发布包并验证 GitHub 资产 SHA-256，先检查配置，再替换；失败恢复 `.bak` 配置、元数据、二进制及先前服务状态。不会覆盖既有系统 Xray
- 操作使用互斥锁和配置/元数据 SHA-256 检查；检测到并发变更须重新读取。异常断电可能留下 `.lock`，需先确认无操作运行，再人工清理，面板不会强行抢锁
- 两套内核的移除分别执行；部分失败会停止后续操作，需重新读取实际状态。其他配置、程序和服务保留

运行现有检查（包含 XHTTP 隔离部署和回滚模拟）：

```bash
bun run test
bun run build
```

可将真实的固定版本 Xray 交给同一套部署回归脚本，检查生产脚本生成的 `config.stage.json`，覆盖合法/非法配置、旧 `.stage` 路径拒绝、权限、清理、启动/停止、编辑/删除、停止状态升级和回滚。该模式只将系统服务、下载及文件路径隔离到本机临时目录，不替换 Xray 配置检查命令：

```bash
NGP_TEST_XRAY_BIN=/absolute/path/to/xray bun scripts/verify-xhttp.mjs
```

执行结果分为任务回传、子进程退出码和操作后置状态三层校验。面板用独立父 shell 输出与本次请求关联的完成回执，不覆盖子脚本原有的 EXIT 清理/回滚 trap；失败标记、非零退出码、缺失/重复回执、截断输出或不完整成功结果均停止前端状态提交，并要求重新读取。错误详情会脱敏后显示，不在浏览器历史中保存原始配置或凭据。

使用已校验的官方原生二进制运行本机互通测试（只绑定回环地址，不连接线上节点）：

```bash
bun scripts/verify-xhttp-live.mjs /absolute/path/to/xray /absolute/path/to/mihomo
```

该测试运行真实内核，分别用本地 TLS 1.3/H2 目标测试 REALITY 握手、用受测试客户端信任的临时证书测试 TLS 握手，检查 Mihomo YAML 和 URI 导入、IPv4/IPv6 连接、TCP 和 UDP，并计数真实 TCP 连接，确认连接池建立后 12 个并发请求共用不超过 3 条连接、无需另行建连。连接池设置不是所有时刻的 TCP 连接总数硬上限，首次并发建连或连接轮换可能产生额外连接。仅在临时测试配置中放行回环目的地，生产配置保留 Xray 默认的私网保护；不等同于目标 Linux 节点上的 systemd/OpenRC 部署实测。

```bash
bun install
bun run dev
```

生产包：

```bash
bun run package
```
