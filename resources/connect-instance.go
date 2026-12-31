package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/connect"
	connecttypes "github.com/aws/aws-sdk-go-v2/service/connect/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ConnectInstanceResource = "ConnectInstance"

// ConnectInstanceClient is the subset of the Connect API used by ConnectInstance, so it can be mocked.
type ConnectInstanceClient interface {
	ListInstances(ctx context.Context, params *connect.ListInstancesInput,
		optFns ...func(*connect.Options)) (*connect.ListInstancesOutput, error)
	ListTagsForResource(ctx context.Context, params *connect.ListTagsForResourceInput,
		optFns ...func(*connect.Options)) (*connect.ListTagsForResourceOutput, error)
	ListIntegrationAssociations(ctx context.Context, params *connect.ListIntegrationAssociationsInput,
		optFns ...func(*connect.Options)) (*connect.ListIntegrationAssociationsOutput, error)
	DeleteIntegrationAssociation(ctx context.Context, params *connect.DeleteIntegrationAssociationInput,
		optFns ...func(*connect.Options)) (*connect.DeleteIntegrationAssociationOutput, error)
	DeleteInstance(ctx context.Context, params *connect.DeleteInstanceInput,
		optFns ...func(*connect.Options)) (*connect.DeleteInstanceOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     ConnectInstanceResource,
		Scope:    nuke.Account,
		Resource: &ConnectInstance{},
		Lister:   &ConnectInstanceLister{},
		DependsOn: []string{
			ConnectCampaignsV2InstanceConfigResource,
		},
	})
}

type ConnectInstanceLister struct {
	mockSvc ConnectInstanceClient
}

func (l *ConnectInstanceLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc ConnectInstanceClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = connect.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource

	paginator := connect.NewListInstancesPaginator(svc, &connect.ListInstancesInput{
		MaxResults: aws.Int32(10),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.InstanceSummaryList {
			instance := &resp.InstanceSummaryList[i]

			var tags map[string]string
			if instance.Arn != nil {
				tagsResp, err := svc.ListTagsForResource(ctx, &connect.ListTagsForResourceInput{
					ResourceArn: instance.Arn,
				})
				if err != nil {
					opts.Logger.WithError(err).Warnf("unable to fetch tags for connect instance: %s", *instance.Arn)
				} else {
					tags = tagsResp.Tags
				}
			}

			resources = append(resources, &ConnectInstance{
				svc:                    svc,
				ID:                     instance.Id,
				ARN:                    instance.Arn,
				Alias:                  instance.InstanceAlias,
				Status:                 string(instance.InstanceStatus),
				IdentityManagementType: string(instance.IdentityManagementType),
				CreatedTime:            instance.CreatedTime,
				Tags:                   tags,
			})
		}
	}

	return resources, nil
}

type ConnectInstance struct {
	svc                    ConnectInstanceClient
	ID                     *string           `description:"The identifier of the Connect instance"`
	ARN                    *string           `description:"The ARN of the Connect instance"`
	Alias                  *string           `description:"The alias of the Connect instance"`
	Status                 string            `description:"The state of the Connect instance"`
	IdentityManagementType string            `description:"The identity management type of the Connect instance"`
	CreatedTime            *time.Time        `description:"When the Connect instance was created"`
	Tags                   map[string]string `description:"The tags associated with the Connect instance"`
}

func (r *ConnectInstance) Filter() error {
	if r.Status == string(connecttypes.InstanceStatusCreationInProgress) {
		return errors.New("cannot delete connect instance while creation is in progress")
	}
	return nil
}

// Remove deletes the integration associations before the instance. Once the instance is gone they
// can no longer be removed, and an orphaned association blocks deleting its event integration.
func (r *ConnectInstance) Remove(ctx context.Context) error {
	if r.Status == string(connecttypes.InstanceStatusActive) {
		if err := r.removeIntegrationAssociations(ctx); err != nil {
			return err
		}
	}

	_, err := r.svc.DeleteInstance(ctx, &connect.DeleteInstanceInput{
		InstanceId: r.ID,
	})
	return err
}

func (r *ConnectInstance) removeIntegrationAssociations(ctx context.Context) error {
	paginator := connect.NewListIntegrationAssociationsPaginator(r.svc, &connect.ListIntegrationAssociationsInput{
		InstanceId: r.ID,
		MaxResults: aws.Int32(100),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return err
		}

		for _, assoc := range resp.IntegrationAssociationSummaryList {
			_, err := r.svc.DeleteIntegrationAssociation(ctx, &connect.DeleteIntegrationAssociationInput{
				InstanceId:               r.ID,
				IntegrationAssociationId: assoc.IntegrationAssociationId,
			})
			if err != nil {
				var notFound *connecttypes.ResourceNotFoundException
				if errors.As(err, &notFound) {
					continue
				}
				return err
			}
		}
	}

	return nil
}

func (r *ConnectInstance) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ConnectInstance) String() string {
	if r.Alias != nil {
		return *r.Alias
	}
	return aws.ToString(r.ID)
}
