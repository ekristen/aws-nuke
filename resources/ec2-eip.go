package resources

import (
	"context"
	"errors"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/service/ec2"
	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	"github.com/aws/smithy-go"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const EC2AddressResource = "EC2Address"

func init() {
	registry.Register(&registry.Registration{
		Name:     EC2AddressResource,
		Scope:    nuke.Account,
		Resource: &EC2Address{},
		Lister:   &EC2AddressLister{},
	})
}

type EC2AddressLister struct {
	svc EC2API
}

func (l *EC2AddressLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	svc := l.svc
	if svc == nil {
		svc = ec2.NewFromConfig(*opts.Config)
	}

	resp, err := svc.DescribeAddresses(ctx, &ec2.DescribeAddressesInput{})
	if err != nil {
		return nil, err
	}

	resources := make([]resource.Resource, 0)
	for i := range resp.Addresses {
		out := &resp.Addresses[i]
		resources = append(resources, &EC2Address{
			svc:                svc,
			AllocationID:       out.AllocationId,
			PublicIP:           out.PublicIp,
			CustomerOwnedIP:    out.CustomerOwnedIp,
			NetworkBorderGroup: out.NetworkBorderGroup,
			Tags:               out.Tags,
		})
	}

	return resources, nil
}

type EC2Address struct {
	svc                EC2API
	AllocationID       *string        `description:"The allocation ID of the address"`
	PublicIP           *string        `description:"The public IP address"`
	CustomerOwnedIP    *string        `description:"The customer-owned IP address"`
	NetworkBorderGroup *string        `description:"The network border group the address is advertised from"`
	Tags               []ec2types.Tag `description:"The tags associated with the address"`
}

func (r *EC2Address) Remove(ctx context.Context) error {
	_, err := r.svc.ReleaseAddress(ctx, &ec2.ReleaseAddressInput{
		AllocationId:       r.AllocationID,
		NetworkBorderGroup: r.NetworkBorderGroup,
	})
	if err == nil {
		return nil
	}

	// An address can't be released while it has a reverse DNS (PTR) record. Resetting the record is
	// asynchronous, so the release fails until it completes and is retried on a later pass.
	var apiErr smithy.APIError
	if r.AllocationID != nil && errors.As(err, &apiErr) && apiErr.ErrorCode() == "InvalidAddress.PtrSet" {
		if _, resetErr := r.svc.ResetAddressAttribute(ctx, &ec2.ResetAddressAttributeInput{
			AllocationId: r.AllocationID,
			Attribute:    ec2types.AddressAttributeNameDomainName,
		}); resetErr != nil {
			return fmt.Errorf("unable to reset the address's PTR record: %w", resetErr)
		}
	}

	return err
}

func (r *EC2Address) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *EC2Address) String() string {
	if r.PublicIP != nil {
		return *r.PublicIP
	}
	if r.CustomerOwnedIP != nil {
		return *r.CustomerOwnedIP
	}
	if r.AllocationID != nil {
		return *r.AllocationID
	}
	return ""
}
