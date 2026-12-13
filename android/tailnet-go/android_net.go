// Android apps cannot read the routing table: the kernel denies NETLINK_ROUTE
// to app UIDs, so Go's net.Interfaces fails with permission denied and netmon
// never finishes starting, which makes every tailnet dial fail immediately.
//
// This fallback synthesizes one interface from the source address the kernel
// picks for a UDP dial (no packets are sent). It mirrors tailscale's own
// androidbin fallback and only runs on Android after net.Interfaces failed.
package tailnet

import (
	"errors"
	"net"
	"net/netip"
	"runtime"
	"time"

	"tailscale.com/feature"
	"tailscale.com/net/netmon"
)

func init() {
	if runtime.GOOS != "android" {
		return
	}
	if !feature.Register("dshandroidnet") {
		return
	}
	netmon.HookInterfacesFallback.Set(androidFallbackInterfaces)
}

func androidFallbackInterfaces() ([]netmon.Interface, error) {
	var addrs []net.Addr
	if ip, ok := outboundIP("udp4", "8.8.8.8:53"); ok {
		addrs = append(addrs, &net.IPNet{IP: ip.AsSlice(), Mask: net.CIDRMask(32, 32)})
	}
	if ip, ok := outboundIP("udp6", "[2001:4860:4860::8888]:53"); ok {
		addrs = append(addrs, &net.IPNet{IP: ip.AsSlice(), Mask: net.CIDRMask(128, 128)})
	}
	if len(addrs) == 0 {
		return nil, errors.New("tailnet: no outbound route for the fallback interface")
	}
	return []netmon.Interface{{
		Interface: &net.Interface{
			MTU:   1500,
			Name:  "android",
			Flags: net.FlagUp | net.FlagRunning,
		},
		AltAddrs: addrs,
	}}, nil
}

func outboundIP(network, addr string) (netip.Addr, bool) {
	d := net.Dialer{Timeout: 2 * time.Second}
	c, err := d.Dial(network, addr)
	if err != nil {
		return netip.Addr{}, false
	}
	defer c.Close()
	ua, ok := c.LocalAddr().(*net.UDPAddr)
	if !ok {
		return netip.Addr{}, false
	}
	ip, ok := netip.AddrFromSlice(ua.IP)
	if !ok {
		return netip.Addr{}, false
	}
	ip = ip.Unmap()
	if ip.IsLoopback() || ip.IsUnspecified() {
		return netip.Addr{}, false
	}
	return ip, true
}
