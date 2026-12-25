package resources

import (
	"testing"

	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
)

func Test_EC2ManagedPrefixList_String(t *testing.T) {
	r := &EC2ManagedPrefixList{ID: ptr.String("pl-0123456789abcdef0")}

	assert.Equal(t, "pl-0123456789abcdef0", r.String())
}

func Test_EC2ManagedPrefixList_Properties(t *testing.T) {
	r := &EC2ManagedPrefixList{
		ID:            ptr.String("pl-0123456789abcdef0"),
		Name:          ptr.String("office-cidrs"),
		ARN:           ptr.String("arn:aws:ec2:us-east-1:123456789012:prefix-list/pl-0123456789abcdef0"),
		OwnerID:       ptr.String("123456789012"),
		AddressFamily: ptr.String("IPv4"),
		State:         ptr.String(string(ec2types.PrefixListStateCreateComplete)),
		Tags: []ec2types.Tag{
			{Key: ptr.String("Environment"), Value: ptr.String("test")},
		},
	}

	props := r.Properties()

	assert.Equal(t, "pl-0123456789abcdef0", props.Get("ID"))
	assert.Equal(t, "office-cidrs", props.Get("Name"))
	assert.Equal(t, "123456789012", props.Get("OwnerID"))
	assert.Equal(t, "IPv4", props.Get("AddressFamily"))
	assert.Equal(t, string(ec2types.PrefixListStateCreateComplete), props.Get("State"))
	assert.Equal(t, "test", props.Get("tag:Environment"))
}

func Test_EC2ManagedPrefixList_Filter(t *testing.T) {
	cases := []struct {
		name    string
		ownerID string
		state   string
		wantErr bool
	}{
		{"owned by account", "123456789012", string(ec2types.PrefixListStateCreateComplete), false},
		{"owned by account, modify-failed can still be deleted", "123456789012", "modify-failed", false},
		{"aws managed", "AWS", string(ec2types.PrefixListStateCreateComplete), true},
		{"shared from another account", "210987654321", string(ec2types.PrefixListStateCreateComplete), true},
		{"delete in progress", "123456789012", "delete-in-progress", true},
		{"delete complete", "123456789012", "delete-complete", true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := &EC2ManagedPrefixList{
				accountID: ptr.String("123456789012"),
				ID:        ptr.String("pl-0123456789abcdef0"),
				OwnerID:   ptr.String(tc.ownerID),
				State:     ptr.String(tc.state),
			}

			err := r.Filter()
			if tc.wantErr {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}
