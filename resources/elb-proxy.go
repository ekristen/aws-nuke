package resources

import (
	"context"
	"errors"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/elbproxy"
	elbproxytypes "github.com/aws/aws-sdk-go-v2/service/elbproxy/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	libsettings "github.com/ekristen/libnuke/pkg/settings"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ELBProxyResource = "ELBProxy"

const elbProxyDeletionProtectionKey = "deletion_protection.enabled"

func init() {
	registry.Register(&registry.Registration{
		Name:     ELBProxyResource,
		Scope:    nuke.Account,
		Resource: &ELBProxy{},
		Lister:   &ELBProxyLister{},
		Settings: []string{
			"DisableDeletionProtection",
		},
	})
}

type ELBProxyLister struct {
	svc ELBProxyAPI
}

func (l *ELBProxyLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	svc := l.svc
	if svc == nil {
		svc = elbproxy.NewFromConfig(*opts.Config)
	}

	paginator := elbproxy.NewListProxiesPaginator(svc, &elbproxy.ListProxiesInput{
		MaxResults: aws.Int32(100),
	})
	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range page.Items {
			proxy, err := newELBProxy(ctx, svc, &page.Items[i])
			if err != nil {
				// The listing is repeated while waiting for a deletion to complete, so a proxy can
				// disappear between being listed and being looked up. Failing here would release the
				// resources that depend on the remaining proxies too early.
				var notFound *elbproxytypes.ResourceNotFoundException
				if errors.As(err, &notFound) {
					continue
				}
				return nil, err
			}

			resources = append(resources, proxy)
		}
	}

	return resources, nil
}

// newELBProxy builds the resource from its summary, which lacks the deletion protection state and tags.
func newELBProxy(ctx context.Context, svc ELBProxyAPI, summary *elbproxytypes.ProxySummary) (*ELBProxy, error) {
	proxy := &ELBProxy{
		svc:       svc,
		ARN:       summary.Arn,
		Name:      summary.Name,
		Type:      ptr.String(string(summary.Type)),
		VPCID:     summary.VpcId,
		DNSName:   summary.DnsName,
		CreatedAt: summary.CreatedAt,
	}
	if summary.Status != nil {
		proxy.Status = ptr.String(string(summary.Status.Code))
	}

	if !proxy.isDeleting() {
		attrs, err := svc.GetProxyAttributes(ctx, &elbproxy.GetProxyAttributesInput{
			ProxyIdentifier: summary.Arn,
		})
		if err != nil {
			return nil, err
		}

		proxy.DeletionProtection = ptr.Bool(false)
		for _, attr := range attrs.Attributes {
			if ptr.ToString(attr.Key) == elbProxyDeletionProtectionKey {
				proxy.DeletionProtection = ptr.Bool(ptr.ToString(attr.Value) == "true")
			}
		}
	}

	tags, err := svc.ListTagsForResource(ctx, &elbproxy.ListTagsForResourceInput{
		ResourceArn: summary.Arn,
	})
	if err != nil {
		return nil, err
	}
	proxy.Tags = tags.Tags

	return proxy, nil
}

// ELBProxy is an ELB for Envoy proxy. It is served by the elb-proxy API and is not returned by the
// APIs behind the ELB and ELBv2 resources.
type ELBProxy struct {
	svc                ELBProxyAPI
	settings           *libsettings.Setting
	ARN                *string           `libnuke:"uniqueKey" description:"The ARN of the proxy."`
	Name               *string           `description:"The name of the proxy."`
	Type               *string           `description:"The type of the proxy, e.g. envoy."`
	Status             *string           `description:"The status of the proxy, e.g. active."`
	VPCID              *string           `description:"The ID of the VPC the proxy runs in."`
	DNSName            *string           `description:"The DNS name of the proxy."`
	CreatedAt          *time.Time        `description:"The time the proxy was created."`
	DeletionProtection *bool             `description:"Whether deletion protection is enabled on the proxy."`
	Tags               map[string]string `description:"The tags associated with the proxy."`
}

func (r *ELBProxy) Settings(setting *libsettings.Setting) {
	r.settings = setting
}

func (r *ELBProxy) isDeleting() bool {
	return ptr.ToString(r.Status) == string(elbproxytypes.ProxyStatusCodeDeleteInProgress)
}

// Filter only excludes proxies that are gone. A proxy in delete-in-progress must not be filtered:
// libnuke treats a filtered resource as finished while waiting on it, and would move on to the network
// interfaces, addresses and security groups that the proxy still holds.
func (r *ELBProxy) Filter() error {
	if ptr.ToString(r.Status) == string(elbproxytypes.ProxyStatusCodeDeleted) {
		return errors.New("already deleted")
	}

	return nil
}

// Remove starts the deletion of the proxy. With the DisableDeletionProtection setting enabled, deletion
// protection is turned off first on a proxy that has it. A proxy that is already being deleted is only
// waited for.
func (r *ELBProxy) Remove(ctx context.Context) error {
	if r.isDeleting() {
		return nil
	}

	if ptr.ToBool(r.DeletionProtection) && r.settings != nil && r.settings.GetBool("DisableDeletionProtection") {
		_, err := r.svc.UpdateProxyAttributes(ctx, &elbproxy.UpdateProxyAttributesInput{
			ProxyIdentifier: r.ARN,
			Attributes: []elbproxytypes.Attribute{
				{
					Key:   aws.String(elbProxyDeletionProtectionKey),
					Value: aws.String("false"),
				},
			},
		})
		if err != nil {
			return err
		}
	}

	_, err := r.svc.DeleteProxy(ctx, &elbproxy.DeleteProxyInput{
		ProxyIdentifier: r.ARN,
	})
	return err
}

func (r *ELBProxy) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ELBProxy) String() string {
	return ptr.ToString(r.Name)
}
