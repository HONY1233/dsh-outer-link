package tailnet

import (
	"context"
	"encoding/binary"
	"io"
	"net"
	"strconv"
	"testing"
	"time"
)

type plainDialer struct{}

func (plainDialer) Dial(ctx context.Context, network, address string) (net.Conn, error) {
	var d net.Dialer
	return d.DialContext(ctx, network, address)
}

func startEcho(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				_, _ = io.Copy(conn, conn)
			}()
		}
	}()
	return listener.Addr().String()
}

func startProxy(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go serveSOCKS(listener, plainDialer{})
	return listener.Addr().String()
}

func dialThrough(t *testing.T, proxy string, atyp byte, host string, port int) net.Conn {
	t.Helper()
	conn, err := net.DialTimeout("tcp", proxy, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := conn.Write([]byte{5, 1, 0}); err != nil {
		t.Fatal(err)
	}
	greeting := make([]byte, 2)
	if _, err := io.ReadFull(conn, greeting); err != nil || greeting[1] != 0 {
		t.Fatalf("greeting: %v %v", greeting, err)
	}
	request := []byte{5, 1, 0, atyp}
	switch atyp {
	case 1:
		request = append(request, net.ParseIP(host).To4()...)
	case 3:
		request = append(request, byte(len(host)))
		request = append(request, host...)
	default:
		t.Fatalf("unsupported atyp %d", atyp)
	}
	request = binary.BigEndian.AppendUint16(request, uint16(port))
	if _, err := conn.Write(request); err != nil {
		t.Fatal(err)
	}
	reply := make([]byte, 10)
	if _, err := io.ReadFull(conn, reply); err != nil {
		t.Fatal(err)
	}
	if reply[1] != 0 {
		t.Fatalf("connect failed with code %d", reply[1])
	}
	return conn
}

func roundTrip(t *testing.T, conn net.Conn) {
	t.Helper()
	payload := []byte("hello tailnet")
	if _, err := conn.Write(payload); err != nil {
		t.Fatal(err)
	}
	echo := make([]byte, len(payload))
	if _, err := io.ReadFull(conn, echo); err != nil {
		t.Fatal(err)
	}
	if string(echo) != string(payload) {
		t.Fatalf("echo = %q", echo)
	}
}

func TestSOCKSDomainTarget(t *testing.T) {
	host, portText, err := net.SplitHostPort(startEcho(t))
	if err != nil {
		t.Fatal(err)
	}
	var port int
	parsed, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatal(err)
	}
	port = parsed
	conn := dialThrough(t, startProxy(t), 3, host, port)
	roundTrip(t, conn)
}

func TestSOCKSIPv4Target(t *testing.T) {
	host, portText, err := net.SplitHostPort(startEcho(t))
	if err != nil {
		t.Fatal(err)
	}
	var port int
	parsed, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatal(err)
	}
	port = parsed
	conn := dialThrough(t, startProxy(t), 1, host, port)
	roundTrip(t, conn)
}

func TestSOCKSRejectsUnsupportedCommand(t *testing.T) {
	proxy := startProxy(t)
	conn, err := net.DialTimeout("tcp", proxy, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := conn.Write([]byte{5, 1, 0}); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(conn, make([]byte, 2)); err != nil {
		t.Fatal(err)
	}
	// BIND (0x02) is not offered.
	if _, err := conn.Write([]byte{5, 2, 0, 1, 127, 0, 0, 1, 0, 80}); err != nil {
		t.Fatal(err)
	}
	reply := make([]byte, 10)
	if _, err := io.ReadFull(conn, reply); err != nil {
		t.Fatal(err)
	}
	if reply[1] != 7 {
		t.Fatalf("reply code = %d, want 7", reply[1])
	}
}
