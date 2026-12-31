package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
)

const (
	subprotocol = "omb-relay.v1"

	closeMalformed    = 4400
	closeTokenInvalid = 4401
	closeNotFound     = 4404
	closeNoDataSocket = 4408
	closeReplaced     = 4409
	closeLimited      = 4429
	closeUnavailable  = 4503

	tokenLifetimeSeconds = 12 * 60 * 60
	maxTokenChars        = 2048
)

var (
	b64uText = regexp.MustCompile("^[A-Za-z0-9_-]*$")
	kidText  = regexp.MustCompile("^k[0-9]{1,3}$")
)

func passThrough(code int) bool {
	switch code {
	case 1000, 1001, 4000, 4001, 4002:
		return true
	}
	return false
}

func decodeB64u(value any, size, maxChars int) ([]byte, bool) {
	text, ok := value.(string)
	if !ok || len(text) > maxChars || !b64uText.MatchString(text) {
		return nil, false
	}
	out, err := base64.RawURLEncoding.Strict().DecodeString(text)
	if err != nil || (size >= 0 && len(out) != size) {
		return nil, false
	}
	return out, true
}

func parseObject(text []byte) map[string]any {
	var value map[string]any
	if json.Unmarshal(text, &value) != nil {
		return nil
	}
	return value
}

func isV1(message map[string]any, kind string) bool {
	return message["t"] == kind && message["v"] == float64(1)
}

type admHash [32]byte

func parseAdmit(message map[string]any, max int) ([]admHash, bool) {
	list, ok := message["set"].([]any)
	if message["t"] != "admit" || !ok || len(list) > max {
		return nil, false
	}
	seen := make(map[admHash]bool, len(list))
	set := make([]admHash, 0, len(list))
	for _, item := range list {
		raw, ok := decodeB64u(item, 32, 4096)
		if !ok {
			return nil, false
		}
		hash := admHash(raw)
		if !seen[hash] {
			seen[hash] = true
			set = append(set, hash)
		}
	}
	return set, true
}

type claims struct {
	hid string
	exp float64
}

func parseTokenKeys(text string) (map[string]ed25519.PublicKey, error) {
	object := parseObject([]byte(text))
	if object == nil {
		return nil, errors.New("RELAY_TOKEN_KEYS must be a JSON object")
	}
	if len(object) < 1 || len(object) > 2 {
		return nil, errors.New("RELAY_TOKEN_KEYS must hold 1 to 2 keys")
	}
	keys := make(map[string]ed25519.PublicKey, len(object))
	for kid, value := range object {
		if !kidText.MatchString(kid) {
			return nil, errors.New("RELAY_TOKEN_KEYS has a key id that is not k0 … k999")
		}
		raw, ok := decodeB64u(value, ed25519.PublicKeySize, 4096)
		if !ok {
			return nil, fmt.Errorf("RELAY_TOKEN_KEYS.%s is not a base64url 32-byte Ed25519 public key", kid)
		}
		keys[kid] = raw
	}
	return keys, nil
}

func isSeconds(value any) (float64, bool) {
	n, ok := value.(float64)
	return n, ok && n > 0 && n <= 1<<53-1 && n == math.Trunc(n)
}

func verifyToken(token any, keys map[string]ed25519.PublicKey, now float64, expectHid string) (claims, string) {
	text, ok := token.(string)
	if !ok || len(text) > maxTokenChars {
		return claims{}, "malformed"
	}
	body, signatureText, ok := strings.Cut(text, ".")
	if !ok || strings.Contains(signatureText, ".") {
		return claims{}, "malformed"
	}
	payloadBytes, ok1 := decodeB64u(body, -1, maxTokenChars)
	signature, ok2 := decodeB64u(signatureText, ed25519.SignatureSize, 4096)
	if !ok1 || !ok2 {
		return claims{}, "malformed"
	}
	payload := parseObject(payloadBytes)
	kid, _ := payload["kid"].(string)
	if payload == nil || payload["v"] != float64(1) || !kidText.MatchString(kid) {
		return claims{}, "malformed"
	}
	key := keys[kid]
	if key == nil {
		return claims{}, "kid"
	}
	if !ed25519.Verify(key, []byte(body), signature) {
		return claims{}, "signature"
	}
	_, hidOK := decodeB64u(payload["hid"], 16, 4096)
	iid, _ := payload["iid"].(string)
	iat, iatOK := isSeconds(payload["iat"])
	exp, expOK := isSeconds(payload["exp"])
	if !hidOK || iid == "" || len(iid) > 64 || !iatOK || !expOK || exp <= iat || exp-iat > tokenLifetimeSeconds {
		return claims{}, "malformed"
	}
	if now >= exp {
		return claims{}, "expired"
	}
	hid := payload["hid"].(string)
	if expectHid != "" && hid != expectHid {
		return claims{}, "hid"
	}
	return claims{hid: hid, exp: exp}, ""
}

func hid8(hid string) string {
	raw, _ := base64.RawURLEncoding.DecodeString(hid)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])[:8]
}
