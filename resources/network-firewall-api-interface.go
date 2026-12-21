package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/networkfirewall"
)

// NetworkFirewallAPI defines the interface for the AWS Network Firewall API operations used by the
// NetworkFirewall resource. Defined for dependency injection and test mocking.
type NetworkFirewallAPI interface {
	ListFirewalls(ctx context.Context, params *networkfirewall.ListFirewallsInput,
		optFns ...func(*networkfirewall.Options)) (*networkfirewall.ListFirewallsOutput, error)
	DescribeFirewall(ctx context.Context, params *networkfirewall.DescribeFirewallInput,
		optFns ...func(*networkfirewall.Options)) (*networkfirewall.DescribeFirewallOutput, error)
	UpdateFirewallDeleteProtection(ctx context.Context, params *networkfirewall.UpdateFirewallDeleteProtectionInput,
		optFns ...func(*networkfirewall.Options)) (*networkfirewall.UpdateFirewallDeleteProtectionOutput, error)
	DeleteFirewall(ctx context.Context, params *networkfirewall.DeleteFirewallInput,
		optFns ...func(*networkfirewall.Options)) (*networkfirewall.DeleteFirewallOutput, error)
}
