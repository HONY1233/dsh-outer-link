package tailnet

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"strconv"
	"time"
)

// serveSOCKS5 implements the minimum SOCKS5 surface an HTTP client needs:
// no-auth greeting, CONNECT to IPv4/IPv6/domain. Every outbound connection is
// dialed through tsnet, so DNS for domain targets resolves inside the tailnet.
func serveSOCKS(listener net.Listener, dialer interface {
	Dial(context.Context, string, string) (net.Conn, error)
}) {
	for {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		go handleSOCKS(conn, dialer)
	}
}

func handleSOCKS(conn net.Conn, dialer interface {
	Dial(context.Context, string, string) (net.Conn, error)
}) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))

	header := make([]byte, 2)
	if _, err := io.ReadFull(conn, header); err != nil || header[0] != 5 {
		return
	}
	methods := make([]byte, int(header[1]))
	if _, err := io.ReadFull(conn, methods); err != nil {
		return
	}
	// Only "no authentication" is offered.
	if _, err := conn.Write([]byte{5, 0}); err != nil {
		return
	}

	request := make([]byte, 4)
	if _, err := io.ReadFull(conn, request); err != nil || request[0] != 5 {
		return
	}
	if request[1] != 1 { // CONNECT only
		writeSOCKSReply(conn, 7) // command not supported
		return
	}

	host, err := readSOCKSAddr(conn, request[3])
	if err != nil {
		writeSOCKSReply(conn, 8) // address type not supported
		return
	}
	portBytes := make([]byte, 2)
	if _, err := io.ReadFull(conn, portBytes); err != nil {
		return
	}
	target := net.JoinHostPort(host, strconv.Itoa(int(binary.BigEndian.Uint16(portBytes))))

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	upstream, err := dialer.Dial(ctx, "tcp", target)
	cancel()
	if err != nil {
		writeSOCKSReply(conn, 5) // connection refused
		return
	}
	defer upstream.Close()

	if err := writeSOCKSReply(conn, 0); err != nil {
		return
	}
	_ = conn.SetDeadline(time.Time{})

	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(upstream, conn)
		closeWrite(upstream)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(conn, upstream)
		closeWrite(conn)
		done <- struct{}{}
	}()
	<-done
	<-done
}

func readSOCKSAddr(conn net.Conn, atyp byte) (string, error) {
	switch atyp {
	case 1:
		var raw [4]byte
		if _, err := io.ReadFull(conn, raw[:]); err != nil {
			return "", err
		}
		return net.IP(raw[:]).String(), nil
	case 4:
		var raw [16]byte
		if _, err := io.ReadFull(conn, raw[:]); err != nil {
			return "", err
		}
		return net.IP(raw[:]).String(), nil
	case 3:
		var length [1]byte
		if _, err := io.ReadFull(conn, length[:]); err != nil {
			return "", err
		}
		if length[0] == 0 {
			return "", errors.New("socks: empty domain")
		}
		name := make([]byte, int(length[0]))
		if _, err := io.ReadFull(conn, name); err != nil {
			return "", err
		}
		return string(name), nil
	default:
		return "", errors.New("socks: unsupported address type")
	}
}

func writeSOCKSReply(conn net.Conn, code byte) error {
	// BND.ADDR 0.0.0.0:0 is acceptable for CONNECT.
	_, err := conn.Write([]byte{5, code, 0, 1, 0, 0, 0, 0, 0, 0})
	return err
}

func closeWrite(conn net.Conn) {
	if tcp, ok := conn.(*net.TCPConn); ok {
		_ = tcp.CloseWrite()
	}
}
