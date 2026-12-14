package config

import (
	"strings"
	"testing"
)

func TestLoadRefusesWhatItCannotRead(t *testing.T) {
	t.Setenv("NEOVNDB_USERS_DB_URL", "postgres://localhost/x")
	t.Setenv("NEOVNDB_USERS_SECURE_COOKIE", "sure")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "NEOVNDB_USERS_SECURE_COOKIE") {
		t.Fatalf("want an error naming the setting, got %v", err)
	}
}

func TestLoadValidatesBounds(t *testing.T) {
	cases := []struct {
		key, val, want string
	}{
		{"NEOVNDB_USERS_MAX_ITEMS", "-1", "NEOVNDB_USERS_MAX_ITEMS"},
		{"NEOVNDB_USERS_SESSION_LIFE", "0s", "NEOVNDB_USERS_SESSION_LIFE"},
		{"NEOVNDB_USERS_SIGNIN_WINDOW", "0s", "NEOVNDB_USERS_SIGNIN_WINDOW"},
		{"NEOVNDB_USERS_SIGNUP_WINDOW", "-1s", "NEOVNDB_USERS_SIGNUP_WINDOW"},
		{"NEOVNDB_USERS_BACKUP_CHECK_EVERY", "0s", "NEOVNDB_USERS_BACKUP_CHECK_EVERY"},
	}
	for _, tc := range cases {
		t.Run(tc.key, func(t *testing.T) {
			t.Setenv("NEOVNDB_USERS_DB_URL", "postgres://localhost/x")
			t.Setenv(tc.key, tc.val)
			_, err := Load()
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("%s=%s: want error mentioning %s, got %v", tc.key, tc.val, tc.want, err)
			}
		})
	}
}
