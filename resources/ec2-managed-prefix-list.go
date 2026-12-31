package resources

import (
	"context"
	"errors"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/service/ec2"
	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	"github.com/gotidy/ptr"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const EC2ManagedPrefixListResource = "EC2ManagedPrefixList"

func init() {
	registry.Register(&registry.Registration{
		Name:     EC2ManagedPrefixListResource,
		Scope:    nuke.Account,
		Resource: &EC2ManagedPrefixList{},
		Lister:   &EC2ManagedPrefixListLister{},
		// A prefix list cannot be deleted while a security group rule or route still references it.
		DependsOn: []string{
			EC2SecurityGroupResource,
			EC2RouteTableResource,
		},
	})
}

type EC2ManagedPrefixListLister struct{}

func (l *EC2ManagedPrefixListLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	svc := ec2.NewFromConfig(*opts.Config)

	resources := make([]resource.Resource, 0)

	paginator := ec2.NewDescribeManagedPrefixListsPaginator(svc, &ec2.DescribeManagedPrefixListsInput{})
	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.PrefixLists {
			prefixList := &resp.PrefixLists[i]
			resources = append(resources, &EC2ManagedPrefixList{
				svc:           svc,
				accountID:     opts.AccountID,
				ID:            prefixList.PrefixListId,
				Name:          prefixList.PrefixListName,
				ARN:           prefixList.PrefixListArn,
				OwnerID:       prefixList.OwnerId,
				AddressFamily: prefixList.AddressFamily,
				State:         ptr.String(string(prefixList.State)),
				Tags:          prefixList.Tags,
			})
		}
	}

	return resources, nil
}

type EC2ManagedPrefixList struct {
	svc           *ec2.Client
	accountID     *string
	ID            *string        `description:"The ID of the managed prefix list"`
	Name          *string        `description:"The name of the managed prefix list"`
	ARN           *string        `description:"The Amazon Resource Name (ARN) of the managed prefix list"`
	OwnerID       *string        `description:"The ID of the account that owns the managed prefix list, or AWS for AWS-managed prefix lists"`
	AddressFamily *string        `description:"The IP address family of the managed prefix list (IPv4 or IPv6)"`
	State         *string        `description:"The state of the managed prefix list"`
	Tags          []ec2types.Tag `description:"The tags associated with the managed prefix list"`
}

func (r *EC2ManagedPrefixList) Filter() error {
	// AWS-managed prefix lists (e.g. com.amazonaws.<region>.s3) and lists shared from other accounts
	// are not owned by this account and cannot be deleted.
	if ptr.ToString(r.OwnerID) != ptr.ToString(r.accountID) {
		return errors.New("not owned by account, AWS-managed or shared")
	}

	switch ec2types.PrefixListState(ptr.ToString(r.State)) {
	case ec2types.PrefixListStateDeleteInProgress, ec2types.PrefixListStateDeleteComplete:
		return fmt.Errorf("already being removed (%s)", ptr.ToString(r.State))
	}

	return nil
}

func (r *EC2ManagedPrefixList) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteManagedPrefixList(ctx, &ec2.DeleteManagedPrefixListInput{
		PrefixListId: r.ID,
	})
	return err
}

func (r *EC2ManagedPrefixList) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *EC2ManagedPrefixList) String() string {
	return *r.ID
}
