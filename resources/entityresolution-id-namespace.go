package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const EntityResolutionIDNamespaceResource = "EntityResolutionIDNamespace"

func init() {
	registry.Register(&registry.Registration{
		Name:     EntityResolutionIDNamespaceResource,
		Scope:    nuke.Account,
		Resource: &EntityResolutionIDNamespace{},
		Lister:   &EntityResolutionIDNamespaceLister{},
		// ID mapping workflows use ID namespaces as their input sources, so remove them first.
		// This is ordering only; DeleteIdNamespace does not check for referencing workflows.
		DependsOn: []string{
			EntityResolutionIDMappingWorkflowResource,
		},
		AlternativeResource: "AWS::EntityResolution::IdNamespace",
	})
}

type EntityResolutionIDNamespaceLister struct {
	EntityResolution
	svc EntityResolutionAPI
}

func (l *EntityResolutionIDNamespaceLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = entityresolution.NewFromConfig(*opts.Config)
	}

	paginator := entityresolution.NewListIdNamespacesPaginator(svc, &entityresolution.ListIdNamespacesInput{
		MaxResults: aws.Int32(entityResolutionMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.IdNamespaceSummaries {
			resources = append(resources, &EntityResolutionIDNamespace{
				svc:         svc,
				Name:        item.IdNamespaceName,
				ARN:         item.IdNamespaceArn,
				Type:        string(item.Type),
				Description: item.Description,
				CreatedAt:   item.CreatedAt,
				UpdatedAt:   item.UpdatedAt,
				Tags:        entityResolutionTags(ctx, svc, opts.Logger, item.IdNamespaceArn),
			})
		}
	}

	return resources, nil
}

type EntityResolutionIDNamespace struct {
	svc EntityResolutionAPI

	Name        *string           `description:"The name of the ID namespace"`
	ARN         *string           `description:"The ARN of the ID namespace"`
	Type        string            `description:"The type of the ID namespace (SOURCE or TARGET)"`
	Description *string           `description:"The description of the ID namespace"`
	CreatedAt   *time.Time        `description:"The time that the ID namespace was created"`
	UpdatedAt   *time.Time        `description:"The time that the ID namespace was last updated"`
	Tags        map[string]string `description:"The tags associated with the ID namespace"`
}

// Remove deletes the ID namespace. A namespace that is already gone counts as removed. Any other
// error is returned as is so it is retried.
func (r *EntityResolutionIDNamespace) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteIdNamespace(ctx, &entityresolution.DeleteIdNamespaceInput{
		IdNamespaceName: r.Name,
	})

	var notFound *entityresolutiontypes.ResourceNotFoundException
	if errors.As(err, &notFound) {
		return nil
	}

	return err
}

func (r *EntityResolutionIDNamespace) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *EntityResolutionIDNamespace) String() string {
	return *r.Name
}
