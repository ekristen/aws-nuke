package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/elbproxy"
)

// ELBProxyAPI defines the interface for the ELB for Envoy (elb-proxy) API operations used by the
// ELBProxy resource. Defined for dependency injection and test mocking.
type ELBProxyAPI interface {
	ListProxies(ctx context.Context, params *elbproxy.ListProxiesInput,
		optFns ...func(*elbproxy.Options)) (*elbproxy.ListProxiesOutput, error)
	GetProxyAttributes(ctx context.Context, params *elbproxy.GetProxyAttributesInput,
		optFns ...func(*elbproxy.Options)) (*elbproxy.GetProxyAttributesOutput, error)
	ListTagsForResource(ctx context.Context, params *elbproxy.ListTagsForResourceInput,
		optFns ...func(*elbproxy.Options)) (*elbproxy.ListTagsForResourceOutput, error)
	UpdateProxyAttributes(ctx context.Context, params *elbproxy.UpdateProxyAttributesInput,
		optFns ...func(*elbproxy.Options)) (*elbproxy.UpdateProxyAttributesOutput, error)
	DeleteProxy(ctx context.Context, params *elbproxy.DeleteProxyInput,
		optFns ...func(*elbproxy.Options)) (*elbproxy.DeleteProxyOutput, error)
}
