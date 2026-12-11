# NodeGet SingBox Panel

用于在 NodeGet Dashboard 中安装和管理 sing-box 配置。

## 支持

- 添加 VLESS Reality / HTTP2 Reality
- 按需安装独立 Xray，添加 XHTTP + REALITY（直连、stream-one）和 XHTTP + TLS（证书、packet-up），提供 URI 和 Mihomo YAML
- 添加 VLESS、VMess、Trojan 的 WS / H2 / gRPC / HTTPUpgrade 等常见组合
- 添加 Shadowsocks、TUIC、Hysteria2、AnyTLS、SOCKS
- 为单个入站设置下一跳节点 URI，并按入站独立路由
- 更改端口、UUID、密码、域名和 SNI
- 查看 URI 信息
- 使用 RealiTLScanner + RealityChecker 筛选 Reality 目标
- 安全升级到 sing-box 官方最新稳定版
- 删除配置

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
- 在面板手动启动或重启 sing-box 前，先用节点上的内核检查面板配置
- XHTTP 使用面板专属 `nodeget-xray` 服务，不接管系统已有 Xray；支持独立状态读取、服务控制、配置检查、更新及失败回滚
- XHTTP 服务端固定基线 Xray v26.10.21，客户端联调基线 Mihomo v1.19.33；REALITY 导出已包含必需的 `support-x25519mlkem768=true` 兼容参数
- 经 CDN 接入可选 XHTTP + TLS，填写 CDN 入口、代理域名和节点上的证书链与私钥路径。默认端口 2053，Host 留空时沿用 SNI。两种 XHTTP 模式均为本机出站
- XHTTP 预检使用真实内核支持的 `config.stage.json`；任务回传、进程退出码和操作后置状态分别校验，缺失回执或执行失败时不将候选配置标记为已部署，错误详情会脱敏显示
- VLESS Reality 密钥在添加配置时由面板本地生成
- REALITY 握手域名支持手动输入、粘贴 URL 自动提取，以及按机房地区展开候选面板进行并发测速与一键推荐；内置 35 站纯源站清单并支持在线/经节点同步上游每日巡检结果，可从当前节点验证证书、TLS 1.3、HTTP/2、跳转与公共 CDN 状态并展示建连耗时
- Reality 目标筛选会在节点 cache 目录下载 RealiTLScanner 和 RealityChecker
- Reality 目标筛选只对用户输入的目标运行，不会自动生成扫描范围
