package resources

import (
	"context"
	"fmt"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3GitConnectionResource = "AmplifyGen3GitConnection"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3GitConnectionResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3GitConnection{},
		Lister:   &AmplifyGen3GitConnectionLister{},
	})
}

type AmplifyGen3GitConnectionLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3GitConnectionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListGitConnectionsPaginator(svc, &amplifygen3.ListGitConnectionsInput{
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.GitConnections {
			resources = append(resources, &AmplifyGen3GitConnection{
				svc:      svc,
				Provider: item.Provider,
				Owner:    item.Owner,
			})
		}
	}

	return resources, nil
}

// AmplifyGen3GitConnection is a GitHub or GitLab account connected to Amplify Gen 3 in the account and region.
// While it exists, the account can read the repositories it gives access to. It has no ARN and no tags.
// Deleting it doesn't remove the app installation or authorization on the Git provider's side.
type AmplifyGen3GitConnection struct {
	svc AmplifyGen3API

	Provider amplifygen3types.GitProvider `description:"The Git provider (GITHUB or GITLAB)"`
	Owner    *string                      `description:"The Git provider account of the connection, a user or organization name"`
}

// Remove deletes the Git connection. The delete succeeds even if the connection doesn't exist.
func (r *AmplifyGen3GitConnection) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteGitConnection(ctx, &amplifygen3.DeleteGitConnectionInput{
		Provider: r.Provider,
		Owner:    r.Owner,
	})

	return err
}

func (r *AmplifyGen3GitConnection) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3GitConnection) String() string {
	return fmt.Sprintf("%s:%s", r.Provider, ptr.ToString(r.Owner))
}
