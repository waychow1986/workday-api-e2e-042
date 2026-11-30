#!/usr/bin/env bash
# 探测依赖 postgres（工作日查询服务的数据库）。
# 只用平台探测环境提供的工具（bash、python3）；不需要 psql。
# 读取：AIDH_DEP_POSTGRES_HOST（主机名:端口）、AIDH_DEP_POSTGRES_DATABASE、
#       AIDH_DEP_POSTGRES_USERNAME、AIDH_DEP_POSTGRES_PASSWORD（机密，不输出）、
#       AIDH_DEP_POSTGRES_SSLMODE（disable | require，缺省 disable）。
# 写出：$AIDH_PROBE_RESULT（reachable、authenticated、results）。本依赖没有具名约束，results 为空数组。
# 额外检查（失败时 authenticated 仍按登录结果写，但脚本以非零退出并在 stderr 说明，不含机密）：
#   能在当前库建表、写入、读出并删除（服务启动时要建表）。
set -uo pipefail

: "${AIDH_PROBE_RESULT:?AIDH_PROBE_RESULT 未设置}"

timeout 40 python3 -I - <<'PY'
import base64, hashlib, hmac, json, os, socket, ssl, struct, sys

out_path = os.environ["AIDH_PROBE_RESULT"]
result = {"reachable": False, "authenticated": False, "results": []}

def write():
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)

def fail(msg, code=1):
    write()
    sys.stderr.write(msg + "\n")
    sys.exit(code)

target = os.environ.get("AIDH_DEP_POSTGRES_HOST", "")
db = os.environ.get("AIDH_DEP_POSTGRES_DATABASE", "")
user = os.environ.get("AIDH_DEP_POSTGRES_USERNAME", "")
password = os.environ.get("AIDH_DEP_POSTGRES_PASSWORD", "")
sslmode = (os.environ.get("AIDH_DEP_POSTGRES_SSLMODE") or "disable").strip().lower()

if ":" not in target:
    fail("AIDH_DEP_POSTGRES_HOST 不是 主机名:端口 的形式")
host, _, port = target.rpartition(":")
try:
    port = int(port)
except ValueError:
    fail("AIDH_DEP_POSTGRES_HOST 的端口不是数字")
if not db or not user or not password:
    fail("缺少 DATABASE、USERNAME 或 PASSWORD 接入字段（值不输出）")
if sslmode not in ("disable", "require"):
    fail("AIDH_DEP_POSTGRES_SSLMODE 只能是 disable 或 require")

try:
    sock = socket.create_connection((host, port), timeout=10)
except OSError as e:
    fail("连接失败：%s" % type(e).__name__)

if sslmode == "require":
    sock.sendall(struct.pack("!ii", 8, 80877103))
    if sock.recv(1) != b"S":
        result["reachable"] = True
        fail("服务端不支持 TLS，而 SSLMODE=require")
    ctx = ssl.create_default_context()
    try:
        sock = ctx.wrap_socket(sock, server_hostname=host)
    except ssl.SSLError as e:
        result["reachable"] = True
        fail("TLS 握手失败：%s" % e.reason)

result["reachable"] = True
buf = b""

def recv_exact(n):
    global buf
    while len(buf) < n:
        chunk = sock.recv(65536)
        if not chunk:
            fail("连接被服务端关闭")
        buf += chunk
    data, buf = buf[:n], buf[n:]
    return data

def read_msg():
    t = recv_exact(1)
    (ln,) = struct.unpack("!i", recv_exact(4))
    return t, recv_exact(ln - 4)

def send(t, payload):
    sock.sendall(t + struct.pack("!i", len(payload) + 4) + payload)

def error_fields(payload):
    fields = {}
    for part in payload.split(b"\x00"):
        if part:
            fields[chr(part[0])] = part[1:].decode("utf-8", "replace")
    return fields

params = b"user\x00" + user.encode() + b"\x00database\x00" + db.encode() + b"\x00\x00"
startup = struct.pack("!i", 196608) + params
sock.sendall(struct.pack("!i", len(startup) + 4) + startup)

client_nonce = base64.b64encode(os.urandom(18)).decode()
client_first_bare = "n=,r=" + client_nonce
server_sig = None
while True:
    t, p = read_msg()
    if t == b"E":
        f = error_fields(p)
        # 28P01 口令错误、28000 认证规格不符；其他错误（如库不存在 3D000）同样视为未通过认证
        fail("认证失败：SQLSTATE %s" % f.get("C", "?"))
    if t != b"R":
        continue
    (code,) = struct.unpack("!i", p[:4])
    if code == 0:
        break  # AuthenticationOk
    if code == 3:  # 明文口令（仅在 TLS 或受信网络中由服务端要求）
        send(b"p", password.encode() + b"\x00")
    elif code == 5:  # MD5
        salt = p[4:8]
        inner = hashlib.md5(password.encode() + user.encode()).hexdigest().encode()
        send(b"p", b"md5" + hashlib.md5(inner + salt).hexdigest().encode() + b"\x00")
    elif code == 10:  # SASL
        mechs = [m for m in p[4:].split(b"\x00") if m]
        if b"SCRAM-SHA-256" not in mechs:
            fail("服务端不提供 SCRAM-SHA-256")
        first = ("n,," + client_first_bare).encode()
        send(b"p", b"SCRAM-SHA-256\x00" + struct.pack("!i", len(first)) + first)
    elif code == 11:  # SASLContinue
        server_first = p[4:].decode()
        attrs = dict(kv.split("=", 1) for kv in server_first.split(","))
        nonce, salt, iters = attrs["r"], base64.b64decode(attrs["s"]), int(attrs["i"])
        if not nonce.startswith(client_nonce):
            fail("SCRAM nonce 不一致")
        salted = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iters)
        client_key = hmac.new(salted, b"Client Key", hashlib.sha256).digest()
        stored_key = hashlib.sha256(client_key).digest()
        without_proof = "c=biws,r=" + nonce
        auth_msg = ",".join([client_first_bare, server_first, without_proof]).encode()
        client_sig = hmac.new(stored_key, auth_msg, hashlib.sha256).digest()
        proof = bytes(a ^ b for a, b in zip(client_key, client_sig))
        server_key = hmac.new(salted, b"Server Key", hashlib.sha256).digest()
        server_sig = base64.b64encode(hmac.new(server_key, auth_msg, hashlib.sha256).digest()).decode()
        send(b"p", (without_proof + ",p=" + base64.b64encode(proof).decode()).encode())
    elif code == 12:  # SASLFinal
        final = dict(kv.split("=", 1) for kv in p[4:].decode().split(","))
        if final.get("v") != server_sig:
            fail("服务端 SCRAM 签名校验失败")
    else:
        fail("不支持的认证方式 %d" % code)

result["authenticated"] = True

# 等待 ReadyForQuery
while True:
    t, p = read_msg()
    if t == b"Z":
        break
    if t == b"E":
        fail("登录后出错：SQLSTATE %s" % error_fields(p).get("C", "?"))

def simple_query(sql):
    send(b"Q", sql.encode() + b"\x00")
    rows, err = [], None
    while True:
        t, p = read_msg()
        if t == b"D":
            (n,) = struct.unpack("!h", p[:2]); off = 2; row = []
            for _ in range(n):
                (ln,) = struct.unpack("!i", p[off:off + 4]); off += 4
                row.append(None if ln < 0 else p[off:off + ln].decode()); off += max(ln, 0)
            rows.append(row)
        elif t == b"E":
            err = error_fields(p).get("C", "?")
        elif t == b"Z":
            return rows, err

rows, err = simple_query("SHOW server_version_num")
if err:
    fail("查询版本失败：SQLSTATE %s" % err)
version_num = int(rows[0][0])

# 服务启动时要建表：确认当前账号能在当前库建表、写入、读出（在事务中完成并回滚，不留痕迹）
rows, err = simple_query(
    "BEGIN; CREATE TABLE aidh_probe_tmp (id int); INSERT INTO aidh_probe_tmp VALUES (1); "
    "SELECT count(*) FROM aidh_probe_tmp; ROLLBACK"
)
send(b"X", b"")
sock.close()
write()
if err:
    sys.stderr.write("当前账号不能在库中建表：SQLSTATE %s\n" % err)
    sys.exit(2)
if version_num < 140000:
    sys.stderr.write("PostgreSQL 版本 %d 低于服务要求的 14\n" % version_num)
    sys.exit(3)
print("postgres 可达、已认证、可建表；server_version_num=%d" % version_num)
PY
rc=$?
if [ ! -s "$AIDH_PROBE_RESULT" ]; then
  echo '{"reachable":false,"authenticated":false,"results":[]}' > "$AIDH_PROBE_RESULT"
fi
exit $rc
