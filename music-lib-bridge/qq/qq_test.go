package qq

import "testing"

func TestParseCookieAuthAndBuildMusicuComm(t *testing.T) {
	t.Run("empty cookie", func(t *testing.T) {
		uin, authst, loginType := parseCookieAuth("")
		if uin != "" || authst != "" || loginType != 0 {
			t.Fatalf("unexpected parseCookieAuth: uin=%q authst=%q loginType=%d", uin, authst, loginType)
		}
		comm, paramUin := buildMusicuComm("")
		if comm["uin"] != 0 || paramUin != "0" {
			t.Fatalf("unexpected comm/paramUin: comm[uin]=%v paramUin=%q", comm["uin"], paramUin)
		}
		if _, exists := comm["authst"]; exists {
			t.Fatalf("did not expect authst for empty cookie")
		}
		if _, exists := comm["tmeLoginType"]; exists {
			t.Fatalf("did not expect tmeLoginType for empty cookie")
		}
	})

	t.Run("qq cookie with o0 prefix and Q_H_L key", func(t *testing.T) {
		cookie := "uin=o0123456789; qqmusic_key=Q_H_L_TESTKEY; qm_keyst=Q_H_L_TESTKEY"
		uin, authst, loginType := parseCookieAuth(cookie)
		if uin != "123456789" || authst != "Q_H_L_TESTKEY" || loginType != 2 {
			t.Fatalf("unexpected parseCookieAuth: uin=%q authst=%q loginType=%d", uin, authst, loginType)
		}
		comm, paramUin := buildMusicuComm(cookie)
		if comm["uin"] != "123456789" || paramUin != "123456789" || comm["authst"] != "Q_H_L_TESTKEY" || comm["tmeLoginType"] != 2 {
			t.Fatalf("unexpected buildMusicuComm result: comm=%#v paramUin=%q", comm, paramUin)
		}
	})

	t.Run("wechat cookie with 19-digit uin and W_X key", func(t *testing.T) {
		cookie := "uin=1152921504606847123; wxuin=1152921504606847123; qqmusic_key=W_X_TESTKEY; qm_keyst=W_X_TESTKEY; tmeLoginType=1"
		uin, authst, loginType := parseCookieAuth(cookie)
		if uin != "1152921504606847123" || authst != "W_X_TESTKEY" || loginType != 1 {
			t.Fatalf("unexpected parseCookieAuth: uin=%q authst=%q loginType=%d", uin, authst, loginType)
		}
		comm, paramUin := buildMusicuComm(cookie)
		if comm["uin"] != "1152921504606847123" || paramUin != "1152921504606847123" || comm["authst"] != "W_X_TESTKEY" || comm["tmeLoginType"] != 1 {
			t.Fatalf("unexpected buildMusicuComm result: comm=%#v paramUin=%q", comm, paramUin)
		}
	})
}
