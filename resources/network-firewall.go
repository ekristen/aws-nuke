package resources

import (
	"context"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/networkfirewall"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	libsettings "github.com/ekristen/libnuke/pkg/settings"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const NetworkFirewallResource = "NetworkFirewall"

func init() {
	registry.Register(&registry.Registration{
		Name:     NetworkFirewallResource,
		Scope:    nuke.Account,
		Resource: &NetworkFirewall{},
		Lister:   &NetworkFirewallLister{},
		DependsOn: []string{
			NetworkFirewallLoggingConfigurationResource,
		},
		AlternativeResource: "AWS::NetworkFirewall::Firewall",
		Settings: []string{
			"DisableDeletionProtection",
		},
	})
}

type NetworkFirewallLister struct {
	svc NetworkFirewallAPI
}

func (l *NetworkFirewallLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	svc := l.svc
	if svc == nil {
		svc = networkfirewall.NewFromConfig(*opts.Config)
	}

	params := &networkfirewall.ListFirewallsInput{
		MaxResults: aws.Int32(100),
	}

	paginator := networkfirewall.NewListFirewallsPaginator(svc, params)
	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, firewall := range page.Firewalls {
			// ListFirewalls returns only the name and ARN; the delete protection state needs a describe.
			desc, err := svc.DescribeFirewall(ctx, &networkfirewall.DescribeFirewallInput{
				FirewallArn: firewall.FirewallArn,
			})
			if err != nil {
				return nil, err
			}

			var deleteProtection bool
			if desc.Firewall != nil {
				deleteProtection = desc.Firewall.DeleteProtection
			}

			resources = append(resources, &NetworkFirewall{
				svc:              svc,
				accountID:        opts.AccountID,
				ARN:              firewall.FirewallArn,
				Name:             firewall.FirewallName,
				DeleteProtection: ptr.Bool(deleteProtection),
			})
		}
	}

	return resources, nil
}

type NetworkFirewall struct {
	svc              NetworkFirewallAPI
	settings         *libsettings.Setting
	accountID        *string
	ARN              *string `description:"The ARN of the firewall."`
	Name             *string `description:"The name of the firewall."`
	DeleteProtection *bool   `description:"Whether delete protection is enabled on the firewall."`
}

func (r *NetworkFirewall) Settings(setting *libsettings.Setting) {
	r.settings = setting
}

// Remove deletes the firewall. With the DisableDeletionProtection setting enabled, delete protection
// is turned off first on a firewall that has it; otherwise DeleteFirewall is called as is and its
// error, if any, is returned unchanged.
func (r *NetworkFirewall) Remove(ctx context.Context) error {
	if ptr.ToBool(r.DeleteProtection) && r.settings != nil && r.settings.GetBool("DisableDeletionProtection") {
		_, err := r.svc.UpdateFirewallDeleteProtection(ctx, &networkfirewall.UpdateFirewallDeleteProtectionInput{
			FirewallArn:      r.ARN,
			DeleteProtection: false,
		})
		if err != nil {
			return err
		}
	}

	_, err := r.svc.DeleteFirewall(ctx, &networkfirewall.DeleteFirewallInput{
		FirewallArn: r.ARN,
	})
	return err
}

func (r *NetworkFirewall) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *NetworkFirewall) String() string {
	return ptr.ToString(r.Name)
}
