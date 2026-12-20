//go:build windows

package runtime

import "testing"

func TestNormalizeWindowsJunctionTarget(t *testing.T) {
	validCases := []struct {
		input      string
		wantPrint  string
		wantSubstr string
	}{
		{
			input:      `C:\Users\demo\bundle\image`,
			wantPrint:  `C:\Users\demo\bundle\image`,
			wantSubstr: `\??\C:\Users\demo\bundle\image`,
		},
		{
			input:      `\\?\D:\资源包\model`,
			wantPrint:  `D:\资源包\model`,
			wantSubstr: `\??\D:\资源包\model`,
		},
		{
			input:      `C:\`,
			wantPrint:  `C:\`,
			wantSubstr: `\??\C:\`,
		},
	}
	for _, tc := range validCases {
		printName, subName, err := normalizeWindowsJunctionTarget(tc.input)
		if err != nil {
			t.Fatalf("normalizeWindowsJunctionTarget(%q) unexpected error: %v", tc.input, err)
		}
		if printName != tc.wantPrint || subName != tc.wantSubstr {
			t.Fatalf("normalizeWindowsJunctionTarget(%q) = (%q, %q), want (%q, %q)", tc.input, printName, subName, tc.wantPrint, tc.wantSubstr)
		}
	}

	invalidCases := []string{
		`\\server\share\bundle\image`,
		`\\?\UNC\server\share\bundle\image`,
		`\\.\PhysicalDrive0`,
		`C:relative\path`,
		``,
	}
	for _, input := range invalidCases {
		if _, _, err := normalizeWindowsJunctionTarget(input); err == nil {
			t.Fatalf("normalizeWindowsJunctionTarget(%q) expected error for non-local-drive target", input)
		}
	}
}
