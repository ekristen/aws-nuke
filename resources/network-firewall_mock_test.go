package resources

import (
	"context"
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/networkfirewall"
	networkfirewalltypes "github.com/aws/aws-sdk-go-v2/service/networkfirewall/types"

	libsettings "github.com/ekristen/libnuke/pkg/settings"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_networkfirewall"
)

const (
	testNetworkFirewallARN1 = "arn:aws:network-firewall:us-east-2:012345678901:firewall/fw-1"
	testNetworkFirewallARN2 = "arn:aws:network-firewall:us-east-2:012345678901:firewall/fw-2"
)

func networkFirewallSettings(disable bool) *libsettings.Setting {
	s := &libsettings.Setting{}
	s.Set("DisableDeletionProtection", disable)
	return s
}

func Test_Mock_NetworkFirewall_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_networkfirewall.NewMockNetworkFirewallAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListFirewalls(gomock.Any(), gomock.Eq(&networkfirewall.ListFirewallsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&networkfirewall.ListFirewallsOutput{
				Firewalls: []networkfirewalltypes.FirewallMetadata{
					{FirewallName: ptr.String("fw-1"), FirewallArn: ptr.String(testNetworkFirewallARN1)},
					{FirewallName: ptr.String("fw-2"), FirewallArn: ptr.String(testNetworkFirewallARN2)},
				},
			}, nil),
		mockSvc.EXPECT().
			DescribeFirewall(gomock.Any(), gomock.Eq(&networkfirewall.DescribeFirewallInput{
				FirewallArn: ptr.String(testNetworkFirewallARN1),
			})).
			Return(&networkfirewall.DescribeFirewallOutput{
				Firewall: &networkfirewalltypes.Firewall{DeleteProtection: true},
			}, nil),
		mockSvc.EXPECT().
			DescribeFirewall(gomock.Any(), gomock.Eq(&networkfirewall.DescribeFirewallInput{
				FirewallArn: ptr.String(testNetworkFirewallARN2),
			})).
			Return(&networkfirewall.DescribeFirewallOutput{
				Firewall: &networkfirewalltypes.Firewall{DeleteProtection: false},
			}, nil),
	)

	lister := NetworkFirewallLister{svc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	fw1 := resources[0].(*NetworkFirewall)
	a.Equal("fw-1", fw1.String())
	a.Equal("fw-1", fw1.Properties().Get("Name"))
	a.Equal(testNetworkFirewallARN1, fw1.Properties().Get("ARN"))
	a.Equal("true", fw1.Properties().Get("DeleteProtection"))

	fw2 := resources[1].(*NetworkFirewall)
	a.Equal("fw-2", fw2.String())
	a.Equal("false", fw2.Properties().Get("DeleteProtection"))
}

func Test_Mock_NetworkFirewall_List_DescribeError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_networkfirewall.NewMockNetworkFirewallAPI(ctrl)
	describeErr := errors.New("describe failed")

	mockSvc.EXPECT().
		ListFirewalls(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&networkfirewall.ListFirewallsOutput{
			Firewalls: []networkfirewalltypes.FirewallMetadata{
				{FirewallName: ptr.String("fw-1"), FirewallArn: ptr.String(testNetworkFirewallARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		DescribeFirewall(gomock.Any(), gomock.Any()).
		Return(nil, describeErr)

	lister := NetworkFirewallLister{svc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, describeErr)
	a.Nil(resources)
}

func Test_Mock_NetworkFirewall_Remove_DisableProtection(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_networkfirewall.NewMockNetworkFirewallAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			UpdateFirewallDeleteProtection(gomock.Any(), gomock.Eq(&networkfirewall.UpdateFirewallDeleteProtectionInput{
				FirewallArn:      ptr.String(testNetworkFirewallARN1),
				DeleteProtection: false,
			})).
			Return(&networkfirewall.UpdateFirewallDeleteProtectionOutput{}, nil).
			Times(1),
		mockSvc.EXPECT().
			DeleteFirewall(gomock.Any(), gomock.Eq(&networkfirewall.DeleteFirewallInput{
				FirewallArn: ptr.String(testNetworkFirewallARN1),
			})).
			Return(&networkfirewall.DeleteFirewallOutput{}, nil),
	)

	r := &NetworkFirewall{
		svc:              mockSvc,
		ARN:              ptr.String(testNetworkFirewallARN1),
		Name:             ptr.String("fw-1"),
		DeleteProtection: ptr.Bool(true),
	}
	r.Settings(networkFirewallSettings(true))

	a.Nil(r.Remove(context.TODO()))
}

func Test_Mock_NetworkFirewall_Remove_SettingEnabledNotProtected(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_networkfirewall.NewMockNetworkFirewallAPI(ctrl)

	mockSvc.EXPECT().UpdateFirewallDeleteProtection(gomock.Any(), gomock.Any()).Times(0)
	mockSvc.EXPECT().
		DeleteFirewall(gomock.Any(), gomock.Eq(&networkfirewall.DeleteFirewallInput{
			FirewallArn: ptr.String(testNetworkFirewallARN1),
		})).
		Return(&networkfirewall.DeleteFirewallOutput{}, nil)

	r := &NetworkFirewall{
		svc:              mockSvc,
		ARN:              ptr.String(testNetworkFirewallARN1),
		Name:             ptr.String("fw-1"),
		DeleteProtection: ptr.Bool(false),
	}
	r.Settings(networkFirewallSettings(true))

	a.Nil(r.Remove(context.TODO()))
}

func Test_Mock_NetworkFirewall_Remove_SettingDisabledProtected(t *testing.T) {
	cases := map[string]*libsettings.Setting{
		"setting false": networkFirewallSettings(false),
		"setting unset": {},
		"nil settings":  nil,
	}

	for name, setting := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_networkfirewall.NewMockNetworkFirewallAPI(ctrl)
			deleteErr := &networkfirewalltypes.InvalidOperationException{
				Message: ptr.String("firewall has delete protection enabled"),
			}

			mockSvc.EXPECT().UpdateFirewallDeleteProtection(gomock.Any(), gomock.Any()).Times(0)
			mockSvc.EXPECT().
				DeleteFirewall(gomock.Any(), gomock.Eq(&networkfirewall.DeleteFirewallInput{
					FirewallArn: ptr.String(testNetworkFirewallARN1),
				})).
				Return(nil, deleteErr)

			r := &NetworkFirewall{
				svc:              mockSvc,
				ARN:              ptr.String(testNetworkFirewallARN1),
				Name:             ptr.String("fw-1"),
				DeleteProtection: ptr.Bool(true),
			}
			r.Settings(setting)

			a.Same(deleteErr, r.Remove(context.TODO()))
		})
	}
}

func Test_Mock_NetworkFirewall_Remove_UpdateProtectionError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_networkfirewall.NewMockNetworkFirewallAPI(ctrl)
	updateErr := errors.New("update failed")

	mockSvc.EXPECT().
		UpdateFirewallDeleteProtection(gomock.Any(), gomock.Any()).
		Return(nil, updateErr)
	mockSvc.EXPECT().DeleteFirewall(gomock.Any(), gomock.Any()).Times(0)

	r := &NetworkFirewall{
		svc:              mockSvc,
		ARN:              ptr.String(testNetworkFirewallARN1),
		Name:             ptr.String("fw-1"),
		DeleteProtection: ptr.Bool(true),
	}
	r.Settings(networkFirewallSettings(true))

	a.ErrorIs(r.Remove(context.TODO()), updateErr)
}
