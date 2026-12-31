package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

type vectors struct {
	V8 struct {
		Token          string
		RelayTokenKeys json.RawMessage
		Claims         struct {
			Hid string
			Exp float64
		}
		Verify []struct {
			Name      string
			Token     any
			Keys      json.RawMessage
			Now       float64
			ExpectHid string
			OK        bool
			Error     string
		}
	}
	V9 struct{ Host, Phone []map[string]any }
}

func readVectors(t *testing.T) vectors {
	t.Helper()
	text, err := os.ReadFile("../test/vectors/e2e-v1.json")
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(text, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestSharedTokenVectors(t *testing.T) {
	v := readVectors(t).V8
	if len(v.Verify) == 0 {
		t.Fatal("no vectors")
	}
	for _, vector := range v.Verify {
		t.Run(vector.Name, func(t *testing.T) {
			keys, err := parseTokenKeys(string(vector.Keys))
			if err != nil {
				t.Fatal(err)
			}
			got, failure := verifyToken(vector.Token, keys, vector.Now, vector.ExpectHid)
			if failure != vector.Error || (failure == "") != vector.OK {
				t.Fatalf("failure %q, want ok=%t %q", failure, vector.OK, vector.Error)
			}
			if vector.OK && got.hid != v.Claims.Hid {
				t.Fatalf("hid %q", got.hid)
			}
		})
	}
}

func TestSharedMessageVectors(t *testing.T) {
	v := readVectors(t).V9
	if !isV1(v.Host[0], "auth") {
		t.Error("auth")
	}
	if set, ok := parseAdmit(v.Host[1], 32); !ok || len(set) != 2 {
		t.Error("admit")
	}
	if _, ok := decodeB64u(v.Host[2]["sid"], 16, 4096); !ok || !isV1(v.Host[2], "data") {
		t.Error("data")
	}
	if _, ok := decodeB64u(v.Phone[0]["adm"], 32, 4096); !ok || !isV1(v.Phone[0], "phone") {
		t.Error("phone")
	}
}

type signer struct {
	private ed25519.PrivateKey
	keys    map[string]ed25519.PublicKey
}

func newSigner(t *testing.T) signer {
	t.Helper()
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return signer{private, map[string]ed25519.PublicKey{"k1": public}}
}

func (s signer) mint(t *testing.T, changes map[string]any) string {
	t.Helper()
	payload := map[string]any{"v": 1, "kid": "k1", "hid": strings.Repeat("A", 22), "iid": "test", "iat": 1_800_000_000, "exp": 1_800_000_000 + tokenLifetimeSeconds}
	for name, value := range changes {
		payload[name] = value
	}
	text, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	body := base64.RawURLEncoding.EncodeToString(text)
	return body + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(s.private, []byte(body)))
}

func TestTokenClaims(t *testing.T) {
	const iat = 1_800_000_000
	s := newSigner(t)
	for _, c := range []struct {
		name    string
		changes map[string]any
		now     float64
		want    string
	}{
		{"fresh", nil, iat, ""},
		{"last second", nil, iat + tokenLifetimeSeconds - 1, ""},
		{"expired", nil, iat + tokenLifetimeSeconds, "expired"},
		{"version", map[string]any{"v": 2}, iat, "malformed"},
		{"kid form", map[string]any{"kid": "K1"}, iat, "malformed"},
		{"unknown kid", map[string]any{"kid": "k2"}, iat, "kid"},
		{"short hid", map[string]any{"hid": strings.Repeat("A", 20)}, iat, "malformed"},
		{"empty iid", map[string]any{"iid": ""}, iat, "malformed"},
		{"longest iid", map[string]any{"iid": strings.Repeat("x", 64)}, iat, ""},
		{"long iid", map[string]any{"iid": strings.Repeat("x", 65)}, iat, "malformed"},
		{"zero iat", map[string]any{"iat": 0, "exp": 3600}, 1, "malformed"},
		{"no lifetime", map[string]any{"exp": iat}, iat, "malformed"},
		{"fractional iat", map[string]any{"iat": iat + 0.5}, iat, "malformed"},
		{"over 12 h", map[string]any{"exp": iat + tokenLifetimeSeconds + 1}, iat, "malformed"},
	} {
		t.Run(c.name, func(t *testing.T) {
			if _, got := verifyToken(s.mint(t, c.changes), s.keys, c.now, ""); got != c.want {
				t.Fatalf("%q, want %q", got, c.want)
			}
		})
	}
}

func TestTokenShape(t *testing.T) {
	s := newSigner(t)
	token := s.mint(t, nil)
	body, signature, _ := strings.Cut(token, ".")
	last := signature[len(signature)-1]
	for name, bad := range map[string]any{
		"not a string":     42.0,
		"too long":         token + strings.Repeat("A", maxTokenChars),
		"padded body":      body + "=." + signature,
		"padded signature": token + "=",
		"stray low bit":    token[:len(token)-1] + string(last^1),
		"short signature":  body + "." + strings.Repeat("A", 84),
		"empty body":       "." + signature,
		"three parts":      token + ".",
		"line break":       body + "\n." + signature,
	} {
		t.Run(name, func(t *testing.T) {
			if _, got := verifyToken(bad, s.keys, 1_800_000_000, ""); got != "malformed" {
				t.Fatalf("%q", got)
			}
		})
	}
}

func TestTokenKeys(t *testing.T) {
	key := strings.Repeat("A", 43)
	for text, ok := range map[string]bool{
		`{"k1":"` + key + `"}`:                                       true,
		`{"k1":"` + key + `","k2":"` + key + `"}`:                    true,
		`{"k1":"` + key + `","k2":"` + key + `","k3":"` + key + `"}`: false,
		`{"key1":"` + key + `"}`:                                     false,
		`{"k1":"` + key[1:] + `"}`:                                   false,
		"{}":                                                         false,
		"[]":                                                         false,
		"null":                                                       false,
	} {
		if _, err := parseTokenKeys(text); (err == nil) != ok {
			t.Errorf("%s: %v", text, err)
		} else if err != nil && strings.Contains(err.Error(), key[1:]) {
			t.Errorf("the error repeats the key: %v", err)
		}
	}
}

func TestDecodeB64uIsStrict(t *testing.T) {
	for text, size := range map[string]int{"AAEC": 3, "_-8": 2, "AA": 1, "": 0} {
		if out, ok := decodeB64u(text, -1, 4096); !ok || len(out) != size {
			t.Errorf("%q: %v %v", text, out, ok)
		}
	}
	for _, text := range []any{"AAE=", "+/8", "AB", "A", "AA\n", 7.0, nil, strings.Repeat("A", 5000)} {
		if _, ok := decodeB64u(text, -1, 4096); ok {
			t.Errorf("%v decoded", text)
		}
	}
}

func TestParseObjectTakesOnlyAnObject(t *testing.T) {
	if parseObject([]byte(`{"a":1}`)) == nil {
		t.Error("an object")
	}
	for _, text := range []string{"[]", "null", "1", `"x"`, "{", "", `{"a":1}x`} {
		if parseObject([]byte(text)) != nil {
			t.Errorf("%s parsed", text)
		}
	}
}

func TestParseAdmit(t *testing.T) {
	entry := func(n int) any {
		return base64.RawURLEncoding.EncodeToString(append(make([]byte, 31), byte(n)))
	}
	full := make([]any, 32)
	for i := range full {
		full[i] = entry(i)
	}
	for _, c := range []struct {
		name string
		set  any
		want int
	}{
		{"32", full, 32}, {"33", append(full, entry(99)), -1}, {"duplicates", []any{entry(1), entry(1)}, 1}, {"empty", []any{}, 0},
		{"short entry", []any{"AAAA"}, -1}, {"not a list", "x", -1}, {"a number", []any{7.0}, -1},
	} {
		set, ok := parseAdmit(map[string]any{"t": "admit", "set": c.set}, 32)
		if ok != (c.want >= 0) || (ok && len(set) != c.want) {
			t.Errorf("%s: %d entries, %t", c.name, len(set), ok)
		}
	}
}
