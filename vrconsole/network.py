import ipaddress
import json
import re
import socket
import subprocess


VIRTUAL = re.compile(r"VMware|VirtualBox|Hyper-V|vEthernet|WSL|TAP|TUN|Clash|Wintun|Loopback", re.I)
OTHER_NETWORKS = tuple(map(ipaddress.IPv4Network, ("198.18.0.0/15", "169.254.0.0/16")))
ADAPTER_COMMAND = r"""
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$adapters = @{}
$gateways = @{}
Get-NetAdapter -IncludeHidden | ForEach-Object {$adapters[[int]$_.ifIndex] = $_}
Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Where-Object {$_.NextHop -ne '0.0.0.0'} | ForEach-Object {$gateways[[int]$_.InterfaceIndex] = $true}
$rows = foreach ($ipv4 in Get-NetIPAddress -AddressFamily IPv4) {
    $index = [int]$ipv4.InterfaceIndex
    $adapter = $adapters[$index]
        [pscustomobject]@{
            name = $ipv4.InterfaceAlias
            description = $adapter.InterfaceDescription
            ip = $ipv4.IPAddress
            physical = [bool]($adapter -and $adapter.HardwareInterface)
            gateway = $gateways.ContainsKey($index)
        }
}
ConvertTo-Json -InputObject @($rows) -Compress
"""


def classify_addresses(rows, port):
    addresses = {}
    for row in rows:
        try:
            address = ipaddress.IPv4Address(row.get("ip"))
        except (ipaddress.AddressValueError, TypeError):
            continue
        if address.is_loopback or address.is_unspecified:
            continue
        name = row.get("name") or ""
        description = row.get("description") or ""
        recommended = (row.get("physical") is True and row.get("gateway") is True
                       and not VIRTUAL.search(name + " " + description)
                       and not any(address in network for network in OTHER_NETWORKS))
        url = f"ws://{address}:{port}/headset/v1"
        prior = addresses.get(url)
        if prior is None or recommended:
            addresses[url] = dict(url=url, name=name, description=description, recommended=recommended)
    return sorted(addresses.values(), key=lambda item: (not item["recommended"], item["name"].casefold(), item["url"]))


def console_addresses(port, lan):
    if not lan:
        return [dict(url=f"ws://127.0.0.1:{port}/headset/v1", name="本机", description="", recommended=False)]
    try:
        output = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ADAPTER_COMMAND],
                                capture_output=True, encoding="utf-8", check=True, timeout=15,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        addresses = classify_addresses(json.loads(output.stdout), port)
        if addresses:
            return addresses
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    try:
        rows = [dict(ip=entry[4][0]) for entry in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
        return classify_addresses(rows, port)
    except OSError:
        return []
