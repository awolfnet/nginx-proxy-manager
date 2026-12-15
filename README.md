# Nginx Proxy Manager（awolfnet 分支版）

这是 [Nginx Proxy Manager](https://github.com/NginxProxyManager/nginx-proxy-manager) 的个人分支，基于上游 **v2.17.1**，
当前版本 **v2.17.1-awolf.2**。主要解决一个问题：在有多个 IP 的服务器上用 `network_mode: host` 部署时，
让 NPM 只在指定的 IP 上监听，把其他 IP 的同名端口（比如 443）留给别的程序。

- Docker Hub 镜像：[`awolfnet/nginx-proxy-manager`](https://hub.docker.com/r/awolfnet/nginx-proxy-manager)
- 标签：`2.17.1-awolf.2`、`latest`
- 架构：`linux/amd64`、`linux/arm64`

## 和上游版本的区别

### 1. 用 `LISTEN_IPS` 只监听指定 IP

设置环境变量 `LISTEN_IPS` 后，NPM 打开的所有端口都只绑定在列出的地址上，不再监听 `0.0.0.0` / `[::]`：

| 监听项 | 端口 |
| --- | --- |
| 代理主机、重定向主机、404 主机 | 80，有证书时加 443 |
| Stream（TCP/UDP 转发） | 各自配置的端口 |
| 默认站点、证书申请用的临时站点 | 80 |
| 镜像自带的兜底站点 | 80、443 |
| 管理界面 | 81（或 `NPM_ADMIN_PORT` 指定的端口） |

- 多个地址用逗号或空格分隔，支持 IPv4 和 IPv6，例如 `'10.0.0.1, 2001:db8::1'`。
- 设置了 `DISABLE_IPV6` 时，列表里的 IPv6 地址会被忽略。
- 列表里有不是 IP 的内容，或者没有可用地址时，容器直接拒绝启动，不会悄悄退回到监听全部地址。
- 不设置这个变量时，行为和上游完全一样。

### 2. 后端 API 只监听 127.0.0.1

上游的后端 API（端口 3000）在所有地址上监听，用 host 网络时会直接暴露在每个 IP 上。
设置了 `LISTEN_IPS` 后，它只监听 `127.0.0.1`。管理界面通过 nginx 转发访问 API，不受影响。

### 3. 修改监听地址后自动更新已有配置

更改 `LISTEN_IPS`（包括新加、修改、删除）后重建容器，已有的代理主机、Stream 等配置会在 nginx 启动前自动改写，
不需要逐个打开保存。

### 4. 版本号带分支标记

登录页和页面底部显示 `v2.17.1-awolf.2`，一眼就能看出运行的是这个分支版本。健康检查接口 `/api` 的
`version` 里多了一个 `tag` 字段（值为 `awolf.2`）。检查更新功能仍然和上游的 2.17.1 比较。

### 5. 健康检查跟随监听地址

设置了 `LISTEN_IPS` 时，容器内的 `check-health` 会改用列表里第一个 IPv4 地址访问管理界面。

### 6. 启动日志显示监听地址和环境变量

容器启动时日志里会输出：

- `Listening on: 10.0.0.1`，或者没设 `LISTEN_IPS` 时输出 `Listening on all addresses (LISTEN_IPS is not set)`。
- 容器拿到的所有环境变量，按名称排序。名称里带 `PASS`、`SECRET`、`TOKEN`、`KEY`、`PRIVATE`、`CREDENTIAL` 的变量值显示为 `******`；
  `*__FILE` 这类指向 Docker secret 文件路径的变量照常显示。

### 7. 设置页的「环境变量」标签

Settings 页面左侧在 Default Site 上方新增「Environment / 环境变量」标签，列出后端进程运行时拿到的全部环境变量，
打码规则和启动日志相同。只有管理员能看到（接口 `GET /api/environment`）。

## 部署

### 准备

- 列出的 IP 必须在容器启动前已经配置在宿主机网卡上，否则 nginx 绑定会失败。
- 其他程序要用同一端口时，也必须绑定到具体 IP（例如 `8.0.0.1:443`），不能绑 `0.0.0.0:443`，否则会和 NPM 冲突。
- 如果在主机的高级配置或 `/data/nginx/custom` 里自己写了 `listen` 指令，请写成带 IP 的形式，例如 `listen 10.0.0.1:443 ssl;`。

### docker-compose.yml 示例

```yml
services:
  app:
    image: 'awolfnet/nginx-proxy-manager:2.17.1-awolf.2'
    restart: unless-stopped
    # host 网络下由 NPM 自己控制监听地址，不需要 ports
    network_mode: host
    environment:
      TZ: 'Asia/Shanghai'
      # 只在这些 IP 上监听，多个用逗号或空格分隔
      LISTEN_IPS: '10.0.0.1'
      # 宿主机没有 IPv6 时打开
      # DISABLE_IPV6: 'true'
      # 管理界面端口，默认 81
      # NPM_ADMIN_PORT: '81'
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
```

启动：

```bash
docker compose up -d
```

然后用浏览器打开 `http://10.0.0.1:81`，按页面提示创建管理员账号。

### 从上游版本迁移

把原来 compose 里的 `image:` 换成 `awolfnet/nginx-proxy-manager:2.17.1-awolf.2`，加上 `LISTEN_IPS`，
然后执行 `docker compose up -d` 重建容器即可。`./data` 和 `./letsencrypt` 目录直接沿用，已有主机的配置会自动改成新的监听地址。

### 验证监听地址

```bash
ss -ltnp | grep -E ':(80|81|443) '
```

应该只看到 `10.0.0.1:80`、`10.0.0.1:81`、`10.0.0.1:443`，不应出现 `0.0.0.0` 或 `[::]`。后端只会出现在 `127.0.0.1:3000`。

### 不用 host 网络时

如果用 Docker 默认的 bridge 网络，不需要设置 `LISTEN_IPS`，在端口映射里写上 IP 就行：

```yml
    ports:
      - '10.0.0.1:80:80'
      - '10.0.0.1:443:443'
      - '10.0.0.1:81:81'
```

## 自己构建镜像

```bash
git clone -b claude/project-thread-c88pkr https://github.com/awolfnet/nginx-proxy-manager.git
cd nginx-proxy-manager
./scripts/ci/frontend-build
docker build -f docker/Dockerfile \
  --build-arg BUILD_VERSION=2.17.1-awolf.2 \
  --build-arg BUILD_COMMIT=$(git log -1 --format=%h) \
  -t awolfnet/nginx-proxy-manager:2.17.1-awolf.2 .
```

---

以下是上游项目原有的说明。

<p align="center">
	<img src="https://nginxproxymanager.com/github.png">
	<br><br>
	<img src="https://img.shields.io/badge/version-2.17.1-green.svg?style=for-the-badge">
	<a href="https://hub.docker.com/repository/docker/jc21/nginx-proxy-manager">
		<img src="https://img.shields.io/docker/stars/jc21/nginx-proxy-manager.svg?style=for-the-badge">
	</a>
	<a href="https://hub.docker.com/repository/docker/jc21/nginx-proxy-manager">
		<img src="https://img.shields.io/docker/pulls/jc21/nginx-proxy-manager.svg?style=for-the-badge">
	</a>
</p>

This project comes as a pre-built Docker image that enables you to easily forward to your websites
running at home or otherwise, including free SSL, without having to know too much about Nginx or Letsencrypt.

- [Quick Setup](#quick-setup)
- [Full Setup](https://nginxproxymanager.com/setup/)
- [Screenshots](https://nginxproxymanager.com/screenshots/)

## Project Goal

I created this project to fill a personal need to provide users with an easy way to accomplish reverse
proxying hosts with SSL termination, and it had to be so easy that a monkey could do it. This goal hasn't changed.
While there might be advanced options, they are optional, and the project should be as simple as possible
so that the barrier to entry here is low.

<a href="https://www.buymeacoffee.com/jc21" target="_blank"><img src="http://public.jc21.com/github/by-me-a-coffee.png" alt="Buy Me A Coffee" style="height: 51px !important;width: 217px !important;" ></a>


## Features

- Beautiful and Secure Admin Interface based on [Tabler](https://tabler.github.io/)
- Easily create forwarding domains, redirections, streams, and 404 hosts without knowing anything about Nginx
- Free SSL using Let's Encrypt or provide your own custom SSL certificates
- Access Lists and basic HTTP Authentication for your hosts
- Advanced Nginx configuration available for super users
- User management, permissions, and audit log

::: warning
`armv7` is no longer supported in version 2.14+. This is due to Nodejs dropping support for armhf. Please
use the `2.13.7` image tag if this applies to you.
:::

## Hosting your home network

I won't go into too much detail here, but here are the basics for someone new to this self-hosted world.

1. Your home router will have a Port Forwarding section somewhere. Log in and find it
2. Add port forwarding for ports 80 and 443 to the server hosting this project
3. Configure your domain name details to point to your home, either with a static ip or a service like
   - DuckDNS
   - [Amazon Route53](https://github.com/jc21/route53-ddns)
   - [Cloudflare](https://github.com/jc21/cloudflare-ddns)
4. Use the Nginx Proxy Manager as your gateway to forward to your other web-based services

## Quick Setup

1. [Install Docker](https://docs.docker.com/install/)
2. Create a docker-compose.yml file similar to this:

```yml
services:
  app:
    image: 'docker.io/jc21/nginx-proxy-manager:latest'
    restart: unless-stopped
    ports:
      - '80:80'
      - '81:81'
      - '443:443'
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
```

This is the bare minimum configuration required. See the [documentation](https://nginxproxymanager.com/setup/) for more.

3. Bring up your stack by running

```bash
docker compose up -d
```

4. Log in to the Admin UI

When your docker container is running, connect to it on port `81` for the admin interface.
Sometimes this can take a little bit because of the entropy of keys.

[http://127.0.0.1:81](http://127.0.0.1:81)


## Contributing

All are welcome to create pull requests for this project, against the `develop` branch. Official releases are created from the `master` branch.

CI is used in this project. All PR's must pass before being considered. After passing,
docker builds for PR's are available on dockerhub for manual verifications.

Documentation within the `develop` branch is available for preview at
[https://develop.nginxproxymanager.com](https://develop.nginxproxymanager.com)


### Contributors

Special thanks to [all of our contributors](https://github.com/NginxProxyManager/nginx-proxy-manager/graphs/contributors).


## Getting Support

1. [Found a bug?](https://github.com/NginxProxyManager/nginx-proxy-manager/issues)
2. [Discussions](https://github.com/NginxProxyManager/nginx-proxy-manager/discussions)
3. [Reddit](https://reddit.com/r/nginxproxymanager)
