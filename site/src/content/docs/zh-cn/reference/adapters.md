---
title: 适配器
description: 所有支持的采集器适配器的完整参考——采集内容、所需凭证和最小权限。
---

适配器由凭据控制启用，因此一个仅有项目配置的全新 clone 只会运行 HTTP 健康检查适配器。AWS 凭据默认启用 Cost Explorer；如果凭据不包含成本读取权限，请使用下文的配置开关将其关闭。

## 适配器参考

| 适配器 | 采集内容 | 凭证 | 最小权限 |
|---|---|---|---|
| HTTP 健康检查 | 公共 URL 的可用性和响应时间 | 无（只需项目的公共 URL） | — |
| Amplify | 部署状态、分支、最新构建 | AWS access key/secret、region | 对已配置应用的 `amplify:GetApp`、`amplify:GetBranch` 和 `amplify:ListJobs` |
| AWS Cost Explorer | 按 AWS 服务划分的账户级当月/上月成本 | AWS access key/secret、region | 只读 Cost Explorer 访问 |
| AWS 应用后端 | Cognito 用户池可用性/用户估算值、DynamoDB 表状态/条目数/大小，以及 Lightsail 实例状态/检查/CPU | AWS access key/secret、资源 ID、可选 region | 对已配置资源的 `cognito-idp:DescribeUserPool` 和 `dynamodb:DescribeTable`；对 `*` 的 `lightsail:GetInstance` 和 `lightsail:GetInstanceMetricData` |
| Supabase 项目健康 | 仪表盘自身项目的可达性 | 仪表盘 Supabase URL + `sb_secret_` key | 仪表盘自身的 secret key |
| 被监控应用 Supabase 聚合 | 通过自定义 RPC 获取的仅计数聚合统计 | 应用的 Supabase URL、anon key、service-role key、RPC 名称 | Service-role key（仅计数 RPC——从不读取原始数据） |
| Resend | 发送域名验证状态 | Resend API key | Full access API key（Resend 没有只读 key；该 key 也能发送邮件） |
| OpenAI 使用量 | Token 总数、请求次数、缓存 Token、按 Key/模型的花费 | OpenAI admin API key | Admin key（使用量端点需要） |
| GitHub Actions | 工作流运行次数、最新状态、分支、持续时间和可选部署状态 | 仓库 `owner/repo` 映射 + 读取 token | Actions: read |
| Cloudflare Pages | 最新生产部署状态 | Cloudflare API token + account ID | 对 Pages 的只读账户访问 |
| Cloudflare 域名 | Zone 状态、DNS 记录数、apex/www/MX、注册商过期信息 | Cloudflare API token、可选 account ID | 只读 token（范围限定为 zones/DNS） |

## 适配器详情

### HTTP 健康检查

探测你项目的公共 URL。不需要凭证——只需在项目配置中设置 `publicUrl`。当公共 URL 位于 Cloudflare Bot Fight Mode 后面时，可以选择使用 `resources.healthCheckUrl` 覆盖。如果需要把部署源站本身的重定向视为健康，而不继续跳转到受保护的自定义域名，请将 `resources.healthCheckFollowRedirects` 设为 `false`。

自定义请求头（`HTTP_HEALTH_CHECK_HEADER_NAME` / `HTTP_HEALTH_CHECK_HEADER_VALUE`）可用于通过 WAF Skip 规则绕过 Super Bot Fight Mode（Pro 计划）。Free 计划的 Bot Fight Mode 无法通过此方式绕过——请改用非 Cloudflare URL 进行健康检查。只有将 `resources.healthCheckBypassHeader` 设为 `true` 的项目才会发送该请求头；重定向离开该网站后不再发送。

### Amplify

从分支最近一次完成的构建读取部署状态，跳过正在运行和已取消的构建。缺少 `amplify:ListJobs` 权限时，部署状态显示为 Unknown，并在采集结果中报告错误。配置字段：`resources.amplifyAppId`、`resources.amplifyBranchName`，region 通过 `AWS_REGION` 设置。

### AWS Cost Explorer

采集按 AWS 服务划分的账户级当月和上月成本。成本保持在账户级别（`project_id` 为 null）——仪表盘不会猜测项目级别的拆分。

提供 AWS 凭据时默认启用。如果这些凭据刻意不包含 Cost Explorer 权限，请设置
`"aws": { "costExplorerEnabled": false }`。

### AWS 应用后端

为后端使用 Cognito、DynamoDB 或 Lightsail 服务器的应用读取聚合元数据。配置
`resources.cognitoUserPoolId`、`resources.dynamoDbTables`、`resources.lightsailInstances` 中的任意项，并可选配置
`resources.awsBackendRegion`。该适配器只调用 `DescribeUserPool`、`DescribeTable`、`GetInstance` 和
`GetInstanceMetricData`，从不列出用户或读取表内项目。失败的状态检查次数和 CPU 覆盖最近 24 小时。

### Supabase 项目健康

检查仪表盘自身 Supabase 项目的可达性。在配置中为仪表盘项目设置 `resources.supabaseProjectRef` 和 `"hubSupabase": true`；URL 和密钥使用仪表盘的 `VITE_SUPABASE_URL` 和 `HUB_SUPABASE_SECRET_KEY`。缺少 project ref 时会跳过此检查。

### 被监控应用 Supabase 聚合

调用你在被监控应用自身 Supabase 项目中定义的仅计数聚合 RPC。参见仓库中的 `docs/examples/app-aggregate-rpc.sql` 示例 RPC。采集器从不读取原始表——只使用 RPC 的聚合输出。

需要设置 `resources.supabaseProjectRef`、`resources.supabaseAggregateRpcName`、`resources.supabaseUrl` 和 `resources.supabaseServiceRoleKey`；四项不齐全时会跳过该适配器。

### Resend

检查发送域名验证状态。

**不采集**投递量的聚合统计，并且没有相关计划。Resend 没有提供任何分析或统计端点：`GET /emails` 返回的是逐条消息的原始记录（收件人地址、主题），且不支持按日期或标签过滤，因此统计投递量意味着要翻遍整个账户的发送历史，并读取本工具承诺永不接触的那类数据。Resend 文档中唯一的聚合方案是把 webhook 事件流式写入你自己运行的数据库，这需要一个常驻的接收端。两者都与本项目的非目标冲突。

### OpenAI 使用量

采集 Token 总数、请求次数、缓存 Token 数和按 API key 及模型的花费。需要 admin API key。配置中可选的 `apiKeyLabels` 为 key ID 提供显示名称。

### GitHub Actions

采集工作流运行次数、最新状态/结论、触发类型、分支和持续时间总计。对采集器自身的仓库使用内置的 `GITHUB_TOKEN`；私有跨仓库采集需要具有 Actions read 权限的 PAT。运行时长由运行持续时间推导，不使用 GitHub 计费端点。由 GitHub 托管的 `dynamic` 运行（例如 Dependabot 更新和 CodeQL 默认设置）不计入统计。

状态取每个工作流在默认分支上最近一次的结果：只要有一个工作流失败，就显示为需要关注，直到同一个工作流成功，或该运行超出统计窗口。已取消的运行会被忽略。

将 `resources.githubRepository` 设置为 `owner/repo`。如需把某个工作流作为项目的部署状态，请将 `resources.githubDeployWorkflow` 设置为该工作流的文件名，例如 `deploy-site.yml`。只统计它在仓库默认分支上的运行，也可以用 `resources.githubDeployBranch` 指定其他分支；如果未指定分支，且该工作流在统计窗口内没有默认分支上的运行（例如由 tag 触发），则使用最近一次非 pull request 的运行。将 `resources.githubActionsEnabled` 设置为 `false` 可停止采集已映射仓库的 GitHub 数据。

### Cloudflare Pages

将 `resources.cloudflarePagesProject` 设置为 Pages 项目名称。提供 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID` 后，采集器会报告最新的生产部署，并排除预览部署。

### Cloudflare 域名

采集 zone 状态、DNS 记录数、apex/www/MX 存在性、代理记录数、注册商名称和过期天数。域名组可以省略 `projectSlug` 以保持在账户级别。Account ID 可在可用时启用注册商过期信息查询。
