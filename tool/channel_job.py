#!/usr/bin/env python3
"""Asks the game server for a long channel video, makes its three qualities and puts them in the bucket."""
import base64, hashlib, hmac, json, os, subprocess, sys, time, urllib.error, urllib.request

KEY = os.environ.get('KEY', '').strip()
REPO = os.environ.get('GITHUB_REPOSITORY', 'haedirasso-star/rivalx')
if not KEY:
    sys.exit(print('R2_SECRET_ACCESS_KEY is not set in the repository: nothing to do'))


def ask(url, body, auth):
    r = urllib.request.Request(url, json.dumps(body).encode(), {'Authorization': auth, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(r, timeout=90) as res:
        return json.loads(res.read() or b'{}')


def rpc(name, what, **more):
    """A fresh guest sign-in each time: converting takes longer than a session lasts."""
    ident = 'rxg_' + hashlib.sha256(b'channel-worker').hexdigest()[:40]
    token = ask(cfg['server'] + '/v2/account/authenticate/device?create=true', {'id': ident}, 'Basic ' + base64.b64encode((cfg['key'] + ':').encode()).decode())['token']
    t = int(time.time())
    sig = hmac.new(KEY.encode(), f"{what}:{more.get('id', '')}:{t}".encode(), hashlib.sha256).hexdigest()
    return ask(f"{cfg['server']}/v2/rpc/{name}?unwrap", {**more, 't': t, 'sig': sig}, 'Bearer ' + token)


def curl(*args):
    subprocess.run(['curl', '-fsS', '--retry', '5', '--retry-all-errors', *args], check=True)


with urllib.request.urlopen(os.environ.get('CONFIG_URL') or f'https://raw.githubusercontent.com/{REPO}/config/app.json', timeout=30) as f:
    cfg = json.load(f)
try:
    job = rpc('channel_job', 'job')
except urllib.error.HTTPError as e:
    said = e.read().decode(errors='replace')
    if e.code in (404, 502, 503) or 'not set up' in said:
        sys.exit(print('the server is not ready for long videos yet'))
    sys.exit(f'the server refused: {said[:200]}')
except (urllib.error.URLError, TimeoutError):
    sys.exit(print('the server is not answering now, tried again later'))
if not job:
    sys.exit(print('no new video'))

good = False
try:
    curl('-o', 'source', job['get'])
    print('video', os.path.getsize('source') // 1048576, 'MB', flush=True)
    if subprocess.run(['which', 'ffmpeg'], capture_output=True).returncode:
        subprocess.run('sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg', shell=True, check=True)
    subprocess.run(['bash', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'channel_video.sh'), 'source', 'out'], check=True)
    for size, url in job['put'].items():
        curl('-T', f'out/{size}.mp4', '-H', 'Content-Type: video/mp4', '-H', 'Cache-Control: public, max-age=31536000, immutable', url)
    good = True
except subprocess.CalledProcessError as e:
    # the command itself holds signed addresses, so only its name and code are shown
    print('::error::', e.cmd[0] if isinstance(e.cmd, list) else 'apt', 'stopped with', e.returncode)
rpc('channel_job_done', 'done' if good else 'failed', id=job['id'], ok=good)
print('ready in three qualities' if good else 'could not be converted')
sys.exit(0 if good else 1)
